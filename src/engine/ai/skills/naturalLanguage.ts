/**
 * MEVO CHARTS AI — Natural Language & Voice Transcript Normalization (Batch 4, Stage H)
 *
 * Normalizes messy conversational phrasing, Web Speech API voice transcripts,
 * informal trading shorthand, self-corrections ("actually...", "wait no..."),
 * follow-up pronouns/ordinals, and combined explain+chart requests.
 */

import type { MarketType } from '../../../types/mevo.ts';
import type { DetectedSelfCorrection, VoiceAndNlpNormalization } from './types.ts';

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
  twelve: '12',
  fourteen: '14',
  twenty: '20',
  'twenty one': '21',
  'twenty-one': '21',
  fifty: '50',
  hundred: '100',
  'two hundred': '200',
  'two-hundred': '200',
};

const INFORMAL_TERM_MAPPINGS: Array<{
  pattern: RegExp;
  informal: string;
  canonical: string;
  replacement: string;
}> = [
  { pattern: /\b(?:b\s+bands|bbands|b-bands|bollinger\s+band)\b/gi, informal: 'b bands', canonical: 'bollinger bands', replacement: 'Bollinger Bands' },
  { pattern: /\bv\s*wop\b|\bv\s+wap\b/gi, informal: 'vwop', canonical: 'vwap', replacement: 'VWAP' },
  { pattern: /\ba\s*vwap\b|\banchored\s+v\s*wap\b/gi, informal: 'avwap', canonical: 'anchored vwap', replacement: 'Anchored VWAP' },
  { pattern: /\br\s+s\s+i\b/gi, informal: 'r s i', canonical: 'rsi', replacement: 'RSI' },
  { pattern: /\be\s+m\s+a\b/gi, informal: 'e m a', canonical: 'ema', replacement: 'EMA' },
  { pattern: /\bs\s+m\s+a\b/gi, informal: 's m a', canonical: 'sma', replacement: 'SMA' },
  { pattern: /\bw\s+m\s+a\b/gi, informal: 'w m a', canonical: 'wma', replacement: 'WMA' },
  { pattern: /\bh\s+m\s+a\b/gi, informal: 'h m a', canonical: 'hma', replacement: 'HMA' },
  { pattern: /\ba\s+t\s+r\b/gi, informal: 'a t r', canonical: 'atr', replacement: 'ATR' },
  { pattern: /\bmac\s+d\b|\bmack\s*d\b|\bm\s+a\s+c\s+d\b/gi, informal: 'mac d', canonical: 'macd', replacement: 'MACD' },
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
];

const SELF_CORRECTION_SPLIT_RE =
  /^(.*?)(?:,\s*|\s+)(?:no\s+wait|wait(?:\s+no)?|actually|scratch\s+that|never\s+mind\s+(?:that)?|i\s+mean|or\s+rather|instead\s+of\s+that)\b[\s,:;-]*(.+)$/i;

const PRONOUN_OR_ORDINAL_RE =
  /\b(it|its|that|this|those|them|the\s+first|the\s+second|the\s+third|the\s+former|the\s+latter|the\s+last\s+one|same\s+one|change\s+it\s+back|undo\s+that)\b/i;

const EXPLAIN_CLAUSE_RE =
  /\b(explain|why|how|what\s+is|what's|compare|difference|interpret|audit|analyze|analyse|check|review|tell\s+me)\b/i;

const ACTION_CLAUSE_RE =
  /\b(add|put|plot|enable|turn\s+on|show|draw|mark|remove|delete|hide|change|switch|set|modify|update|toggle|apply|clear|attach|write|create|build|generate)\b/i;

const ADVERBIAL_ACTUALLY_BEFORE_RE = /\b(?:is|are|was|were|be|been|being|do|does|did|can|could|will|would|should|may|might|has|have|had|that|this|which|it|they|really|not)\s*$/i;
const CORRECTION_FOLLOWS_ACTUALLY_RE = /^\s*(?:make|change|switch|use|add|remove|delete|put|show|hide|draw|plot|set|try|give|let'?s|do\s+it|no|wait|better|just|run|test)\b/i;

export function detectSelfCorrectionInPrompt(text: string): DetectedSelfCorrection {
  const m = text.match(SELF_CORRECTION_SPLIT_RE);
  if (m && m[2] && m[2].trim().length >= 2) {
    const cueRaw = text.slice(m[1].length);
    const cueMatch = cueRaw.match(/\b(no\s+wait|wait(?:\s+no)?|actually|scratch\s+that|never\s+mind(?:\s+that)?|i\s+mean|or\s+rather|instead\s+of\s+that)\b/i);
    const cue = cueMatch?.[0]?.toLowerCase() || 'correction';
    // Guard against inline adverbial "actually" (e.g. "is this pattern actually reliable?")
    if (cue === 'actually') {
      const hasHardSeparator = /[,;:—-]\s*$/.test(cueRaw.slice(0, cueMatch?.index ?? 0));
      const followsCopula = ADVERBIAL_ACTUALLY_BEFORE_RE.test(m[1].trim());
      const startsCorrection = CORRECTION_FOLLOWS_ACTUALLY_RE.test(m[2].trim());
      if (!hasHardSeparator && (followsCopula || !startsCorrection)) {
        return {
          detected: false,
          retainedClause: text.trim(),
        };
      }
    }
    return {
      detected: true,
      cuePhrase: cue,
      discardedClause: m[1].trim(),
      retainedClause: m[2].trim(),
    };
  }
  return {
    detected: false,
    retainedClause: text.trim(),
  };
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

  let working = original.replace(/\s+/g, ' ').trim();

  // Replace spoken number words when preceded by indicator/period/timeframe cues or standalone
  working = working.replace(
    /\b(two hundred|twenty one|two-hundred|twenty-one|fourteen|twenty|fifty|hundred|twelve|ten|zero|one|two|three|four|five|six|seven|eight|nine)\s+(?=period|ema|sma|wma|hma|kama|rsi|atr|bb|bars?|candles?)\b/gi,
    (full) => SPOKEN_NUMBER_WORDS[full.trim().toLowerCase()] ? `${SPOKEN_NUMBER_WORDS[full.trim().toLowerCase()]} ` : full
  );
  working = working.replace(
    /\b(ema|sma|wma|hma|kama|rsi|atr|bb|period|length)\s+(two hundred|twenty one|two-hundred|twenty-one|fourteen|twenty|fifty|hundred|twelve|ten|one|two|three|four|five|six|seven|eight|nine)\b/gi,
    (_full, prefix: string, numWord: string) => {
      const n = SPOKEN_NUMBER_WORDS[numWord.toLowerCase()];
      return n ? `${prefix} ${n}` : _full;
    }
  );

  // Strip spoken fillers conservatively
  working = working.replace(SPOKEN_FILLERS_RE, (m) => {
    strippedFillers.push(m.toLowerCase());
    return ' ';
  });
  working = working.replace(/\s{2,}/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '').trim();

  if (!working) {
    working = original;
  }

  // Canonicalize informal / voice-transcribed financial expressions
  for (const map of INFORMAL_TERM_MAPPINGS) {
    if (map.pattern.test(working)) {
      map.pattern.lastIndex = 0;
      expandedInformalTerms.push({ informal: map.informal, canonical: map.canonical });
      working = working.replace(map.pattern, map.replacement);
    }
  }

  const selfCorrection = detectSelfCorrectionInPrompt(working);
  const subClauses = working
    .split(/\s*(?:\band\s+also\b|\band\s+then\b|\bthen\b|;|\band\b(?=\s+(?:explain|draw|add|remove|hide|show|plot|calculate|check|audit|compare|tell)))\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const hasExplain = EXPLAIN_CLAUSE_RE.test(working);
  const hasAction = ACTION_CLAUSE_RE.test(working);
  const isCompoundExplainAndAction = hasExplain && hasAction && subClauses.length >= 2;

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
    selfCorrection,
    hasPronounOrOrdinalReference: PRONOUN_OR_ORDINAL_RE.test(working),
    isCompoundExplainAndAction,
    compoundSubClauses: subClauses,
    detectedAssetHints: detectMultiAssetHints(working),
    ambiguityReasons,
  };
}
