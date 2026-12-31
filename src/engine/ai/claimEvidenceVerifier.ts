/**
 * MEVO CHARTS — Batch 4.5B.2: Deterministic Claim-to-Evidence Verification Engine
 *
 * Pure, deterministic TypeScript module that inspects identifiable chart-specific
 * factual claims in an AI response against a validated `ChartEvidenceSnapshot`.
 *
 * Non-negotiable guarantees:
 *  - Zero network calls, zero browser APIs, zero Gemini/LLM calls.
 *  - Zero mutation of caller inputs.
 *  - Explicit `coverage: 'targeted_partial'` (never claims comprehensive verification).
 *  - Keeps value match separate from source provenance, freshness, and volume verification.
 *  - Never leaks internal claim IDs, evidence paths, status enums, or snapshot IDs
 *    in user-facing sanitized response text.
 *  - Bounded input length, sentence count, and claim count.
 */

import type { ChartEvidenceSnapshot, IndicatorEvidenceEntry } from './chartEvidenceSnapshot.ts';

export const CLAIM_VERIFIER_SCHEMA_VERSION = '4.5b.1' as const;

export const CLAIM_VERIFIER_LIMITS = {
  maxInputChars: 32_000,
  maxSentences: 160,
  maxClaims: 64,
  maxExcerptChars: 180,
} as const;

export type ClaimCategory =
  | 'identity'
  | 'completed_candle'
  | 'forming_candle'
  | 'indicator'
  | 'structure'
  | 'htf_confluence'
  | 'order_flow'
  | 'data_quality';

export type ClaimVerificationStatus =
  | 'supported_by_snapshot'
  | 'contradicted_by_snapshot'
  | 'unsupported_by_snapshot';

export type ClaimVerificationCoverage = 'targeted_partial' | 'unavailable';

export type ClaimValueUnit =
  | 'price'
  | 'percent'
  | 'volume'
  | 'points'
  | 'indicator'
  | 'count'
  | 'label'
  | 'boolean'
  | 'timestamp'
  | 'unknown';

export interface ClaimSourceQualification {
  valueMatchesSnapshot: boolean;
  provenanceVerified: boolean;
  isLiveAndFresh: boolean;
  volumeUnitVerified: boolean;
  takerVolumeVerified: boolean;
}

export interface ClaimVerificationEntry {
  claimId: string;
  category: ClaimCategory;
  status: ClaimVerificationStatus;
  sentenceIndex: number;
  statementExcerpt: string;
  claimedValue: string | number | boolean | null;
  unit: ClaimValueUnit;
  evidencePath: string | null;
  observedValue: string | number | boolean | null;
  reason: string;
  sourceQualification: ClaimSourceQualification;
}

export interface ClaimVerificationReport {
  schemaVersion: typeof CLAIM_VERIFIER_SCHEMA_VERSION;
  snapshotId: string | null;
  coverage: ClaimVerificationCoverage;
  verificationPerformed: boolean;
  inspectedCount: number;
  supportedCount: number;
  contradictedCount: number;
  unsupportedCount: number;
  skippedOutOfScopeSentenceCount: number;
  truncatedClaims: boolean;
  claims: ClaimVerificationEntry[];
  limitations: string[];
}

export interface ClaimVerificationSummary {
  snapshotId: string | null;
  coverage: ClaimVerificationCoverage;
  inspectedCount: number;
  supportedCount: number;
  contradictedCount: number;
  unsupportedCount: number;
  suppressedSentenceCount: number;
  skippedOutOfScopeSentenceCount: number;
  truncatedClaims: boolean;
  audited: boolean;
  skipReason?: string;
}

export interface SanitizedResponseResult {
  text: string;
  suppressedCount: number;
  allFactualWithheld: boolean;
}

interface ParsedNumericToken {
  value: number;
  decimals: number;
  unit: 'price' | 'percent' | 'volume' | 'indicator' | 'count' | 'points' | 'unknown';
  hasCurrency: boolean;
  hasPercent: boolean;
  raw: string;
}

interface TextSegment {
  index: number;
  raw: string;
  separatorAfter: string;
  kind: 'prose' | 'code_fence' | 'quote' | 'heading' | 'empty';
}

const DEFAULT_LIMITATIONS: string[] = [
  'Targeted deterministic verification covers explicit chart identity, candle OHLCV, installed indicator, market structure, HTF confluence, order-flow, and feed-status patterns only.',
  'Qualitative interpretations, hypotheses, educational explanations, code blocks, and unmapped natural-language phrasing are outside automated claim scope.',
  'Snapshot content integrity does not authenticate client origin or exchange delivery.',
];

const HYPOTHESIS_ONLY_RE =
  /^\s*(?:if\b|when\b|once\b|assuming\b|suppose\b|hypothetically\b|in\s+(?:a|this|that)\s+scenario\b|for\s+example\b|e\.g\.|for\s+instance\b|typically\b|generally\b|usually\b|textbook\b|by\s+definition\b)/i;

const CONDITIONAL_MODAL_RE =
  /\b(?:could\b|might\b|may\b|would\b|perhaps\b|possibly\b|potentially\b|watch\s+for\b|look\s+for\b|expect(?:ed|ing)?\b|target(?:ing)?\b|likely\s+to\b|if\s+(?:price|the\s+price|rsi|ema|sma|macd|it|btc|eth|buyers|sellers)\b)/i;

const EDUCATIONAL_RE =
  /\b(?:for\s+example|e\.g\.|for\s+instance|is\s+defined\s+as|measures\s+momentum|oscillator\s+bounded|ranges?\s+from\s+0\s+to\s+100|typically\s+(?:signals?|indicates?|means?)|generally\s+(?:signals?|indicates?|means?)|in\s+technical\s+analysis|a\s+\d+[- ]period\s+(?:rsi|ema|sma|wma|atr|adx|cci|mfi)\s+(?:measures|averages|calculates|smooths))\b/i;

const QUOTED_INTRO_RE = /\b(?:you\s+(?:asked|wrote|said|mentioned)|the\s+user\s+(?:asked|wrote|said)|quoting)\b/i;

const NEGATIVE_COMPARISON_PREFIX_RE =
  /\b(?:unlike|compared\s+(?:to|with)|versus|\bvs\.?|instead\s+of|rather\s+than|such\s+as|like|e\.g\.?|for\s+example)\s*$/i;

const INDICATOR_ALIAS_LIST: Array<{ alias: string; ids: string[]; label: string }> = [
  { alias: 'supertrend', ids: ['supertrend'], label: 'Supertrend' },
  { alias: 'stochastic', ids: ['stoch'], label: 'Stochastic' },
  { alias: 'bollinger\\s+bands?', ids: ['bb'], label: 'Bollinger Bands' },
  { alias: 'ichimoku', ids: ['ichimoku'], label: 'Ichimoku' },
  { alias: 'donchian', ids: ['donchian'], label: 'Donchian' },
  { alias: 'stoch', ids: ['stoch'], label: 'Stoch' },
  { alias: 'vwap', ids: ['vwap'], label: 'VWAP' },
  { alias: 'macd', ids: ['macd'], label: 'MACD' },
  { alias: 'kama', ids: ['kama'], label: 'KAMA' },
  { alias: 'rsi', ids: ['rsi'], label: 'RSI' },
  { alias: 'ema', ids: ['ema'], label: 'EMA' },
  { alias: 'sma', ids: ['sma'], label: 'SMA' },
  { alias: 'wma', ids: ['wma'], label: 'WMA' },
  { alias: 'hma', ids: ['hma'], label: 'HMA' },
  { alias: 'atr', ids: ['atr'], label: 'ATR' },
  { alias: 'adx', ids: ['adx'], label: 'ADX' },
  { alias: 'cci', ids: ['cci'], label: 'CCI' },
  { alias: 'mfi', ids: ['mfi'], label: 'MFI' },
  { alias: 'obv', ids: ['obv'], label: 'OBV' },
  { alias: 'bb', ids: ['bb'], label: 'BB' },
];

function buildSourceQualification(
  snapshot: ChartEvidenceSnapshot,
  valueMatchesSnapshot: boolean
): ClaimSourceQualification {
  const isLiveAndFresh =
    snapshot.marketData.mode === 'live' &&
    snapshot.marketData.isLive &&
    !snapshot.marketData.isDemoSynthetic &&
    !snapshot.marketData.isDelayedOrEod &&
    snapshot.marketData.freshnessBand === 'within_expected_interval';
  return {
    valueMatchesSnapshot,
    provenanceVerified: snapshot.marketData.provenance.verified,
    isLiveAndFresh,
    volumeUnitVerified:
      snapshot.marketData.volumeUnitVerified && snapshot.dataQuality.volumeUnitVerified,
    takerVolumeVerified: snapshot.orderFlow.takerVolumeVerified,
  };
}

function truncateExcerpt(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= CLAIM_VERIFIER_LIMITS.maxExcerptChars) return compact;
  return `${compact.slice(0, CLAIM_VERIFIER_LIMITS.maxExcerptChars - 3)}...`;
}

function parseNumericToken(rawToken: string): ParsedNumericToken | null {
  const trimmed = rawToken.trim();
  if (!trimmed) return null;

  const hasPercent = trimmed.endsWith('%');
  let core = hasPercent ? trimmed.slice(0, -1).trim() : trimmed;
  let negative = false;
  if (core.startsWith('-') || core.startsWith('−')) {
    negative = true;
    core = core.slice(1).trim();
  } else if (core.startsWith('+')) {
    core = core.slice(1).trim();
  }

  let hasCurrency = false;
  if (core.startsWith('$')) {
    hasCurrency = true;
    core = core.slice(1).trim();
  }

  if (!/^\d{1,3}(?:,\d{3})*(?:\.\d+)?$|^\d+(?:\.\d+)?$/.test(core)) {
    return null;
  }

  const normalized = core.replace(/,/g, '');
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric)) return null;

  const dotIdx = normalized.indexOf('.');
  const decimals = dotIdx >= 0 ? normalized.length - dotIdx - 1 : 0;
  const value = negative ? -numeric : numeric;

  return {
    value,
    decimals,
    unit: hasPercent ? 'percent' : hasCurrency ? 'price' : 'unknown',
    hasCurrency,
    hasPercent,
    raw: trimmed,
  };
}

/**
 * Precision-aware numeric comparison.
 * Tolerance is strictly derived from the claimed token's displayed decimal precision
 * (half-ULP + 1e-9 float epsilon). Never applies broad percentage tolerances.
 */
function numbersMatchAtPrecision(parsed: ParsedNumericToken, observed: number): boolean {
  if (!Number.isFinite(observed) || !Number.isFinite(parsed.value)) return false;
  const tol = 0.5 * 10 ** -parsed.decimals + 1e-9;
  return Math.abs(parsed.value - observed) <= tol;
}

/**
 * Splits text into ordered prose / code_fence / quote / heading segments while
 * preserving exact original text and separators for conservative suppression.
 */
function segmentResponseText(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const lines = text.split('\n');
  let inFence = false;
  let fenceLines: string[] = [];
  let idx = 0;

  const pushSeg = (raw: string, separatorAfter: string, kind: TextSegment['kind']) => {
    segments.push({ index: idx++, raw, separatorAfter, kind });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineSep = i < lines.length - 1 ? '\n' : '';
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      if (!inFence) {
        inFence = true;
        fenceLines = [line];
      } else {
        fenceLines.push(line);
        pushSeg(fenceLines.join('\n'), lineSep, 'code_fence');
        fenceLines = [];
        inFence = false;
      }
      continue;
    }

    if (inFence) {
      fenceLines.push(line);
      continue;
    }

    if (!trimmed) {
      pushSeg(line, lineSep, 'empty');
      continue;
    }

    if (/^>/.test(trimmed)) {
      pushSeg(line, lineSep, 'quote');
      continue;
    }

    if (/^#{1,6}\s/.test(trimmed)) {
      pushSeg(line, lineSep, 'heading');
      continue;
    }

    // Split prose line into sentences preserving decimal numbers & abbreviations.
    const sentenceParts = splitProseLineIntoSentences(line);
    for (let j = 0; j < sentenceParts.length; j++) {
      const part = sentenceParts[j];
      const sep = j < sentenceParts.length - 1 ? ' ' : lineSep;
      if (!part.trim()) continue;
      if (QUOTED_INTRO_RE.test(part) && /["“].*["”]/.test(part)) {
        pushSeg(part, sep, 'quote');
      } else {
        pushSeg(part, sep, 'prose');
      }
    }
  }

  if (inFence && fenceLines.length > 0) {
    pushSeg(fenceLines.join('\n'), '', 'code_fence');
  }

  return segments;
}

function splitProseLineIntoSentences(line: string): string[] {
  const results: string[] = [];
  let start = 0;
  let inBacktick = false;
  let inDoubleQuote = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '`') {
      inBacktick = !inBacktick;
      continue;
    }
    if (ch === '"' && !inBacktick) {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }
    if (inBacktick || inDoubleQuote) continue;

    if (ch === '.' || ch === '!' || ch === '?') {
      const prev = i > 0 ? line[i - 1] : '';
      const next = i + 1 < line.length ? line[i + 1] : '';
      // Avoid splitting decimal numbers (58.4), ellipses (...), or e.g. / i.e.
      if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) continue;
      if (ch === '.' && next === '.') continue;
      if (ch === '.') {
        const before = line.slice(Math.max(0, i - 4), i + 1).toLowerCase();
        if (before.endsWith('e.g.') || before.endsWith('i.e.') || before.endsWith('vs.')) continue;
      }
      if (next === ' ' || next === '\t' || next === '') {
        const slice = line.slice(start, i + 1).trim();
        if (slice) results.push(slice);
        start = i + 1;
        while (start < line.length && line[start] === ' ') start++;
        i = start - 1;
      }
    }
  }

  const tail = line.slice(start).trim();
  if (tail) results.push(tail);
  return results;
}

/**
 * Strips inline backticks and quoted substrings before running regex claim extractors
 * so quoted user text or inline code snippets never generate false factual claims.
 */
function stripInlineQuotedAndCode(sentence: string): string {
  return sentence
    .replace(/`[^`]*`/g, ' ')
    .replace(/["“][^"”]*["”]/g, ' ');
}

function isSentenceOutOfScope(cleaned: string): boolean {
  const t = cleaned.trim();
  if (!t) return true;
  if (t.endsWith('?')) return true;
  if (HYPOTHESIS_ONLY_RE.test(t)) return true;
  if (EDUCATIONAL_RE.test(t)) return true;
  if (QUOTED_INTRO_RE.test(t)) return true;
  return false;
}

function hasConditionalBeforeIndex(text: string, idx: number): boolean {
  const windowStart = Math.max(0, idx - 60);
  const prefix = text.slice(windowStart, idx);
  return CONDITIONAL_MODAL_RE.test(prefix);
}

function extractTimeMsFromIsoIfPresent(raw: string): number | null {
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeMarketTypeLabel(raw: string): string {
  const k = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (k === 'usdm') return 'usdm';
  if (k === 'coinm') return 'coinm';
  return k;
}

function normalizeChartTypeLabel(raw: string): string {
  const k = raw.toLowerCase();
  if (k === 'candlestick') return 'candle';
  return k;
}

function findMatchingIndicators(
  snapshot: ChartEvidenceSnapshot,
  aliasIds: string[],
  period: number | null
): IndicatorEvidenceEntry[] {
  const lowerIds = new Set(aliasIds.map((x) => x.toLowerCase()));
  const byId = snapshot.indicators.filter(
    (entry) =>
      lowerIds.has(entry.id.toLowerCase()) ||
      lowerIds.has(entry.name.toLowerCase())
  );
  if (period === null) return byId;
  return byId.filter((entry) => entry.period === period);
}

function extractClaimsFromSentence(
  sentenceRaw: string,
  sentenceIndex: number,
  snapshot: ChartEvidenceSnapshot,
  nextId: () => string
): { claims: ClaimVerificationEntry[]; outOfScope: boolean } {
  const cleaned = stripInlineQuotedAndCode(sentenceRaw);
  if (isSentenceOutOfScope(cleaned)) {
    return { claims: [], outOfScope: true };
  }

  const claims: ClaimVerificationEntry[] = [];
  const pushClaim = (
    c: Omit<ClaimVerificationEntry, 'claimId' | 'sentenceIndex' | 'statementExcerpt' | 'sourceQualification'>,
    valueMatchesSnapshot: boolean
  ) => {
    claims.push({
      claimId: nextId(),
      sentenceIndex,
      statementExcerpt: truncateExcerpt(sentenceRaw),
      sourceQualification: buildSourceQualification(snapshot, valueMatchesSnapshot),
      ...c,
    });
  };

  // --------------------------------------------------------------------------
  // 1. Chart Identity
  // --------------------------------------------------------------------------
  const symRe =
    /\b(?:active\s+(?:chart\s+)?symbol|current\s+(?:chart\s+)?symbol|chart\s+symbol)\s+(?:is|was)\s+([A-Z0-9][A-Z0-9/_-]{1,19})\b/gi;
  for (const m of cleaned.matchAll(symRe)) {
    const matchIdx = m.index ?? 0;
    if (NEGATIVE_COMPARISON_PREFIX_RE.test(cleaned.slice(0, matchIdx))) continue;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimed = m[1].toUpperCase();
    const observed = snapshot.identity.symbol.toUpperCase();
    const match = claimed === observed;
    pushClaim(
      {
        category: 'identity',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimed,
        unit: 'label',
        evidencePath: 'identity.symbol',
        observedValue: observed,
        reason: match
          ? 'Claimed active symbol matches snapshot identity.'
          : `Claimed active symbol "${claimed}" conflicts with snapshot symbol "${observed}".`,
      },
      match
    );
  }

  const tfRe =
    /\b(?:active\s+(?:chart\s+)?timeframe|current\s+(?:chart\s+)?timeframe|chart\s+timeframe)\s+(?:is|was)\s+(1m|3m|5m|15m|30m|1h|2h|4h|6h|8h|12h|1d|3d|1w|10d|1mo)\b/gi;
  for (const m of cleaned.matchAll(tfRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimed = m[1].toLowerCase();
    const observed = snapshot.identity.timeframe.toLowerCase();
    const match = claimed === observed;
    pushClaim(
      {
        category: 'identity',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimed,
        unit: 'label',
        evidencePath: 'identity.timeframe',
        observedValue: observed,
        reason: match
          ? 'Claimed active timeframe matches snapshot identity.'
          : `Claimed timeframe "${claimed}" conflicts with snapshot timeframe "${observed}".`,
      },
      match
    );
  }

  const mktRe =
    /\b(?:active\s+market\s+type|market\s+type)\s+(?:is|was)\s+(spot|usdm|usd-?m|coinm|coin-?m|forex|equity|etf|index|commodity|synthetic|csv)\b/gi;
  for (const m of cleaned.matchAll(mktRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimed = normalizeMarketTypeLabel(m[1]);
    const observed = snapshot.identity.marketType;
    const match = claimed === observed;
    pushClaim(
      {
        category: 'identity',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimed,
        unit: 'label',
        evidencePath: 'identity.marketType',
        observedValue: observed,
        reason: match
          ? 'Claimed market type matches snapshot identity.'
          : `Claimed market type "${claimed}" conflicts with snapshot marketType "${observed}".`,
      },
      match
    );
  }

  const chartTypeRe =
    /\b(?:active\s+chart\s+type|chart\s+type)\s+(?:is|was)\s+(candle|candlestick|hollow|ohlc|line|area|baseline|step|heikin|renko|range|linebreak|kagi|pnf)\b/gi;
  for (const m of cleaned.matchAll(chartTypeRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimed = normalizeChartTypeLabel(m[1]);
    const observed = snapshot.identity.chartType;
    const match = claimed === observed;
    pushClaim(
      {
        category: 'identity',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimed,
        unit: 'label',
        evidencePath: 'identity.chartType',
        observedValue: observed,
        reason: match
          ? 'Claimed chart type matches snapshot identity.'
          : `Claimed chart type "${claimed}" conflicts with snapshot chartType "${observed}".`,
      },
      match
    );
  }

  // --------------------------------------------------------------------------
  // 2 & 3. Forming Candle vs Latest Completed Candle
  // --------------------------------------------------------------------------
  const formingCandleRe =
    /\b(?:forming|live|incomplete|unclosed|developing)\s+(?:candle(?:'s)?|bar(?:'s)?)\s+(open|high|low|close|volume)\s+(?:is|was|at|=|currently(?:\s+at)?)\s+([+\-−]?\$?\d[\d,]*(?:\.\d+)?%?)/gi;
  for (const m of cleaned.matchAll(formingCandleRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const fieldName = m[1].toLowerCase() as 'open' | 'high' | 'low' | 'close' | 'volume';
    const fieldKey = fieldName === 'volume' ? 'v' : (fieldName[0] as 'o' | 'h' | 'l' | 'c');
    const parsed = parseNumericToken(m[2]);
    const incomplete = snapshot.marketData.incompleteBar;
    const evPath = `marketData.incompleteBar.${fieldKey}`;

    if (!parsed) {
      pushClaim(
        {
          category: 'forming_candle',
          status: 'unsupported_by_snapshot',
          claimedValue: m[2],
          unit: 'unknown',
          evidencePath: evPath,
          observedValue: incomplete ? incomplete[fieldKey] : null,
          reason: 'Numeric value could not be safely interpreted.',
        },
        false
      );
      continue;
    }
    if (parsed.hasPercent) {
      pushClaim(
        {
          category: 'forming_candle',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed.raw,
          unit: 'percent',
          evidencePath: evPath,
          observedValue: incomplete ? incomplete[fieldKey] : null,
          reason: 'Percentage unit cannot verify a forming candle OHLCV measurement.',
        },
        false
      );
      continue;
    }
    if (!incomplete) {
      pushClaim(
        {
          category: 'forming_candle',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed.value,
          unit: fieldName === 'volume' ? 'volume' : 'price',
          evidencePath: 'marketData.incompleteBar',
          observedValue: null,
          reason: 'No forming/incomplete candle is present in the snapshot.',
        },
        false
      );
      continue;
    }
    const observed = incomplete[fieldKey];
    const match = numbersMatchAtPrecision(parsed, observed);
    pushClaim(
      {
        category: 'forming_candle',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: parsed.value,
        unit: fieldName === 'volume' ? 'volume' : 'price',
        evidencePath: evPath,
        observedValue: observed,
        reason: match
          ? `Forming candle ${fieldName} matches snapshot incompleteBar.${fieldKey}.`
          : `Claimed forming candle ${fieldName} (${parsed.raw}) conflicts with observed ${observed}.`,
      },
      match
    );
  }

  // Forming candle falsely called finalized/confirmed close
  if (
    /\b(?:forming|live|incomplete|unclosed)\s+(?:candle|bar)\b[^.;]{0,40}\b(?:is|represents|counts\s+as)\s+(?:a\s+)?(?:finalized|confirmed|completed|closed)\s+(?:close|break|bos|choch|mss)\b/i.test(
      cleaned
    )
  ) {
    pushClaim(
      {
        category: 'forming_candle',
        status: 'contradicted_by_snapshot',
        claimedValue: 'forming_as_confirmed',
        unit: 'label',
        evidencePath: 'marketData.incompleteBar.isClosed',
        observedValue: false,
        reason: 'A forming/incomplete candle is not finalized and cannot establish a confirmed close or structural event.',
      },
      false
    );
  }

  const completedCandleRe =
    /\b(?:latest|last|most\s+recent|previous|prior)\s+(?:(?:completed|closed|finalized)\s+)?(?:(?:candle(?:'s)?|bar(?:'s)?)\s+)?(open|high|low|close|volume)\s+(?:is|was|at|=|printed\s+at|finished\s+at|closed\s+at|currently(?:\s+at)?)\s+([+\-−]?\$?\d[\d,]*(?:\.\d+)?%?)/gi;
  for (const m of cleaned.matchAll(completedCandleRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    // Skip if preceded immediately by forming/live/incomplete qualifier
    const leadWindow = cleaned.slice(Math.max(0, matchIdx - 20), matchIdx);
    if (/\b(?:forming|live|incomplete|unclosed|developing)\s*$/i.test(leadWindow)) continue;
    // Skip indicator expressions like "latest RSI close" or "prior swing high"
    const wholeMatch = m[0];
    if (/\b(?:swing\s+high|swing\s+low)\b/i.test(wholeMatch)) continue;

    const isPrior = /\b(?:previous|prior)\b/i.test(wholeMatch);
    const bar = isPrior
      ? snapshot.marketData.priorCompletedBar
      : snapshot.marketData.latestCompletedBar;
    const barPath = isPrior ? 'marketData.priorCompletedBar' : 'marketData.latestCompletedBar';
    const fieldName = m[1].toLowerCase() as 'open' | 'high' | 'low' | 'close' | 'volume';
    const fieldKey = fieldName === 'volume' ? 'v' : (fieldName[0] as 'o' | 'h' | 'l' | 'c');
    const evPath = `${barPath}.${fieldKey}`;
    const parsed = parseNumericToken(m[2]);

    if (!parsed) {
      pushClaim(
        {
          category: 'completed_candle',
          status: 'unsupported_by_snapshot',
          claimedValue: m[2],
          unit: 'unknown',
          evidencePath: evPath,
          observedValue: bar ? bar[fieldKey] : null,
          reason: 'Numeric value could not be safely interpreted.',
        },
        false
      );
      continue;
    }
    if (parsed.hasPercent) {
      pushClaim(
        {
          category: 'completed_candle',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed.raw,
          unit: 'percent',
          evidencePath: evPath,
          observedValue: bar ? bar[fieldKey] : null,
          reason: 'Percentage unit cannot verify a completed candle price or volume value.',
        },
        false
      );
      continue;
    }
    if (!bar) {
      pushClaim(
        {
          category: 'completed_candle',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed.value,
          unit: fieldName === 'volume' ? 'volume' : 'price',
          evidencePath: barPath,
          observedValue: null,
          reason: 'No completed candle is available in the snapshot.',
        },
        false
      );
      continue;
    }

    const observed = bar[fieldKey];
    const match = numbersMatchAtPrecision(parsed, observed);
    const matchesFormingInstead =
      !match &&
      !isPrior &&
      snapshot.marketData.incompleteBar !== null &&
      numbersMatchAtPrecision(parsed, snapshot.marketData.incompleteBar[fieldKey]);

    if (
      match &&
      fieldName === 'volume' &&
      /\bverified\s+exchange(?:-traded)?\s+volume\b/i.test(cleaned) &&
      !(snapshot.marketData.volumeUnitVerified && snapshot.dataQuality.volumeUnitVerified)
    ) {
      pushClaim(
        {
          category: 'completed_candle',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed.value,
          unit: 'volume',
          evidencePath: 'dataQuality.volumeUnitVerified',
          observedValue: false,
          reason: 'Volume matches the snapshot number, but volume unit verification is unavailable.',
        },
        true
      );
      continue;
    }

    pushClaim(
      {
        category: 'completed_candle',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: parsed.value,
        unit: fieldName === 'volume' ? 'volume' : 'price',
        evidencePath: evPath,
        observedValue: observed,
        reason: match
          ? `Latest completed candle ${fieldName} matches snapshot ${evPath}.`
          : matchesFormingInstead
            ? `Claimed completed candle ${fieldName} (${parsed.raw}) matches the unfinalized forming candle (${snapshot.marketData.incompleteBar?.[fieldKey]}) rather than the latest completed candle (${observed}).`
            : `Claimed completed candle ${fieldName} (${parsed.raw}) conflicts with observed ${observed}.`,
      },
      match
    );
  }

  // Completed candle timestamp check
  const tsRe =
    /\b(?:latest|last)\s+(?:completed|closed)\s+(?:candle|bar)\s+(?:timestamp|time)\s+(?:is|was|at)\s+(\d{4}-\d{2}-\d{2}T[\d:.]+Z?|\d{10,16})/gi;
  for (const m of cleaned.matchAll(tsRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const bar = snapshot.marketData.latestCompletedBar;
    if (!bar) {
      pushClaim(
        {
          category: 'completed_candle',
          status: 'unsupported_by_snapshot',
          claimedValue: m[1],
          unit: 'timestamp',
          evidencePath: 'marketData.latestCompletedBar.t',
          observedValue: null,
          reason: 'No completed candle timestamp is available in the snapshot.',
        },
        false
      );
      continue;
    }
    const rawTs = m[1];
    const claimedMs = /^\d+$/.test(rawTs) ? Number(rawTs) : extractTimeMsFromIsoIfPresent(rawTs);
    if (claimedMs === null || !Number.isFinite(claimedMs)) {
      pushClaim(
        {
          category: 'completed_candle',
          status: 'unsupported_by_snapshot',
          claimedValue: rawTs,
          unit: 'timestamp',
          evidencePath: 'marketData.latestCompletedBar.t',
          observedValue: bar.t,
          reason: 'Claimed timestamp could not be safely parsed.',
        },
        false
      );
      continue;
    }
    const match = Math.abs(claimedMs - bar.t) <= 1_000;
    pushClaim(
      {
        category: 'completed_candle',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimedMs,
        unit: 'timestamp',
        evidencePath: 'marketData.latestCompletedBar.t',
        observedValue: bar.t,
        reason: match
          ? 'Completed candle timestamp matches snapshot.'
          : `Claimed timestamp (${claimedMs}) conflicts with observed (${bar.t}).`,
      },
      match
    );
  }

  // --------------------------------------------------------------------------
  // 4. Indicator Readings
  // --------------------------------------------------------------------------
  for (const spec of INDICATOR_ALIAS_LIST) {
    const indRe = new RegExp(
      `\\b(?:(prior|previous)\\s+)?${spec.alias}(?:\\s*\\(\\s*(\\d{1,4})\\s*\\))?\\s+(?:(?:reading|value)\\s+)?(?:is|was|stands\\s+at|reads|sits\\s+at|=)(?:\\s+(?:currently|now|around|at))?\\s+([+\\-−]?\\$?\\d[\\d,]*(?:\\.\\d+)?%?)`,
      'gi'
    );
    for (const m of cleaned.matchAll(indRe)) {
      const matchIdx = m.index ?? 0;
      if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
      // Avoid matching "RSI is 0 to 100" textbook definitions
      const tail = cleaned.slice(matchIdx + m[0].length, matchIdx + m[0].length + 12);
      if (/^\s*(?:to|or\s+below|or\s+above)\s+\d/i.test(tail)) continue;

      const isPrior = Boolean(m[1]);
      const period = m[2] ? Number(m[2]) : null;
      const parsed = parseNumericToken(m[3]);
      if (!parsed) continue;

      const matches = findMatchingIndicators(snapshot, spec.ids, period);
      if (matches.length === 0) {
        pushClaim(
          {
            category: 'indicator',
            status: 'unsupported_by_snapshot',
            claimedValue: parsed.value,
            unit: parsed.hasPercent ? 'percent' : 'indicator',
            evidencePath: 'indicators',
            observedValue: null,
            reason: `${spec.label}${period !== null ? `(${period})` : ''} is not installed in the active chart snapshot.`,
          },
          false
        );
        continue;
      }

      if (matches.length > 1) {
        pushClaim(
          {
            category: 'indicator',
            status: 'unsupported_by_snapshot',
            claimedValue: parsed.value,
            unit: parsed.hasPercent ? 'percent' : 'indicator',
            evidencePath: 'indicators',
            observedValue: null,
            reason: `Multiple ${spec.label} instances are installed; period/instance is ambiguous.`,
          },
          false
        );
        continue;
      }

      const entry = matches[0];
      const basePath = `indicators[uid=${entry.uid}]`;
      if (entry.status !== 'valid') {
        pushClaim(
          {
            category: 'indicator',
            status: 'unsupported_by_snapshot',
            claimedValue: parsed.value,
            unit: parsed.hasPercent ? 'percent' : 'indicator',
            evidencePath: `${basePath}.status`,
            observedValue: entry.status,
            reason: `${entry.name} status is "${entry.status}" and cannot support a valid numeric reading.`,
          },
          false
        );
        continue;
      }

      if (parsed.hasPercent && entry.id.toLowerCase() !== 'rsi' && entry.id.toLowerCase() !== 'mfi') {
        pushClaim(
          {
            category: 'indicator',
            status: 'unsupported_by_snapshot',
            claimedValue: parsed.raw,
            unit: 'percent',
            evidencePath: `${basePath}.${isPrior ? 'priorValue' : 'value'}`,
            observedValue: isPrior ? entry.priorValue : entry.value,
            reason: `Percentage unit does not match ${entry.name} reading semantics.`,
          },
          false
        );
        continue;
      }

      if (
        /\b(?:completed[- ]bar|finalized|closed[- ]bar)\b/i.test(cleaned) &&
        !entry.isFromCompletedBar
      ) {
        pushClaim(
          {
            category: 'indicator',
            status: 'contradicted_by_snapshot',
            claimedValue: true,
            unit: 'boolean',
            evidencePath: `${basePath}.isFromCompletedBar`,
            observedValue: false,
            reason: `${entry.name} reading is not flagged as originating from a completed bar.`,
          },
          false
        );
        continue;
      }

      const targetField = isPrior ? 'priorValue' : 'value';
      const observed = isPrior ? entry.priorValue : entry.value;
      if (observed === null) {
        pushClaim(
          {
            category: 'indicator',
            status: 'unsupported_by_snapshot',
            claimedValue: parsed.value,
            unit: 'indicator',
            evidencePath: `${basePath}.${targetField}`,
            observedValue: null,
            reason: `${entry.name} ${targetField} is unavailable in the snapshot.`,
          },
          false
        );
        continue;
      }

      const match = numbersMatchAtPrecision(parsed, observed);
      pushClaim(
        {
          category: 'indicator',
          status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
          claimedValue: parsed.value,
          unit: 'indicator',
          evidencePath: `${basePath}.${targetField}`,
          observedValue: observed,
          reason: match
            ? `${entry.name}${entry.period !== null ? `(${entry.period})` : ''} ${targetField} matches snapshot.`
            : `Claimed ${entry.name} ${targetField} (${parsed.raw}) conflicts with observed ${observed}.`,
        },
        match
      );
    }
  }

  // --------------------------------------------------------------------------
  // 5. Market Structure (BOS, CHoCH, MSS, Swings, FVGs, OBs, Zones)
  // --------------------------------------------------------------------------
  const latestEventRe =
    /\blatest\s+(?:confirmed\s+)?(?:structure\s+)?event\s+(?:is|was)\s+(?:a\s+)?(bullish|bearish)\s+(bos|choch|mss|breakout|false\s+breakout)(?:\s+at\s+\$?([\d,]+(?:\.\d+)?))?/gi;
  for (const m of cleaned.matchAll(latestEventRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimedDir = m[1].toUpperCase();
    const claimedTypeRaw = m[2].replace(/\s+/g, '_').toUpperCase();
    const claimedType = claimedTypeRaw === 'CHOCH' ? 'CHoCH' : claimedTypeRaw;
    const claimedLevel = m[3] ? parseNumericToken(m[3]) : null;
    const latest = snapshot.structure.structuralLevels.latestEventLevel;

    if (!latest) {
      pushClaim(
        {
          category: 'structure',
          status: 'unsupported_by_snapshot',
          claimedValue: `${claimedDir} ${claimedType}`,
          unit: 'label',
          evidencePath: 'structure.structuralLevels.latestEventLevel',
          observedValue: null,
          reason: 'No confirmed structure event is available in the snapshot.',
        },
        false
      );
      continue;
    }

    const dirMatch = latest.direction === claimedDir;
    const typeMatch = latest.type.toUpperCase() === claimedType.toUpperCase();
    const levelMatch = claimedLevel ? numbersMatchAtPrecision(claimedLevel, latest.level) : true;
    const match = dirMatch && typeMatch && levelMatch;

    pushClaim(
      {
        category: 'structure',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimedLevel
          ? `${claimedDir} ${claimedType} @ ${claimedLevel.raw}`
          : `${claimedDir} ${claimedType}`,
        unit: claimedLevel ? 'price' : 'label',
        evidencePath: 'structure.structuralLevels.latestEventLevel',
        observedValue: `${latest.direction} ${latest.type} @ ${latest.level}`,
        reason: match
          ? 'Latest confirmed structure event matches snapshot.'
          : `Claimed latest event conflicts with snapshot (${latest.direction} ${latest.type} @ ${latest.level}).`,
      },
      match
    );
  }

  // General confirmed structure event claim (not already caught by latestEventRe)
  const confirmedEventRe =
    /\b(?:there\s+is\s+a\s+|shows?\s+a\s+|printed\s+a\s+|recorded\s+a\s+)confirmed\s+(bullish|bearish)\s+(bos|choch|mss|breakout|false\s+breakout)(?:\s+at\s+\$?([\d,]+(?:\.\d+)?))?/gi;
  for (const m of cleaned.matchAll(confirmedEventRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimedDir = m[1].toUpperCase();
    const claimedTypeRaw = m[2].replace(/\s+/g, '_').toUpperCase();
    const claimedType = claimedTypeRaw === 'CHOCH' ? 'CHoCH' : claimedTypeRaw;
    const claimedLevel = m[3] ? parseNumericToken(m[3]) : null;
    const events = snapshot.structure.confirmedEvents;

    const matchingEvent = events.find(
      (ev) =>
        ev.direction === claimedDir &&
        ev.type.toUpperCase() === claimedType.toUpperCase() &&
        (!claimedLevel || numbersMatchAtPrecision(claimedLevel, ev.level))
    );

    if (matchingEvent) {
      pushClaim(
        {
          category: 'structure',
          status: 'supported_by_snapshot',
          claimedValue: claimedLevel
            ? `${claimedDir} ${claimedType} @ ${claimedLevel.raw}`
            : `${claimedDir} ${claimedType}`,
          unit: claimedLevel ? 'price' : 'label',
          evidencePath: 'structure.confirmedEvents',
          observedValue: `${matchingEvent.direction} ${matchingEvent.type} @ ${matchingEvent.level}`,
          reason: 'Matching confirmed structure event exists in snapshot.',
        },
        true
      );
    } else {
      pushClaim(
        {
          category: 'structure',
          status: 'unsupported_by_snapshot',
          claimedValue: claimedLevel
            ? `${claimedDir} ${claimedType} @ ${claimedLevel.raw}`
            : `${claimedDir} ${claimedType}`,
          unit: claimedLevel ? 'price' : 'label',
          evidencePath: 'structure.confirmedEvents',
          observedValue:
            events.length === 0
              ? 'none'
              : events.map((e) => `${e.direction} ${e.type} @ ${e.level}`).slice(-3).join('; '),
          reason: 'No matching confirmed structure event is present in the snapshot.',
        },
        false
      );
    }
  }

  // Confirmed swing high / low
  const swingRe =
    /\b(?:latest|most\s+recent)\s+(?:confirmed\s+)?swing\s+(high|low)\s+(?:is|was|at)\s+\$?([\d,]+(?:\.\d+)?)/gi;
  for (const m of cleaned.matchAll(swingRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const isHigh = m[1].toLowerCase() === 'high';
    const node = isHigh
      ? snapshot.structure.structuralLevels.latestSwingHigh
      : snapshot.structure.structuralLevels.latestSwingLow;
    const evPath = isHigh
      ? 'structure.structuralLevels.latestSwingHigh.price'
      : 'structure.structuralLevels.latestSwingLow.price';
    const parsed = parseNumericToken(m[2]);
    if (!parsed) continue;
    if (!node) {
      pushClaim(
        {
          category: 'structure',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed.value,
          unit: 'price',
          evidencePath: evPath,
          observedValue: null,
          reason: `No confirmed swing ${m[1].toLowerCase()} is present in the snapshot.`,
        },
        false
      );
      continue;
    }
    const match = numbersMatchAtPrecision(parsed, node.price);
    pushClaim(
      {
        category: 'structure',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: parsed.value,
        unit: 'price',
        evidencePath: evPath,
        observedValue: node.price,
        reason: match
          ? `Latest confirmed swing ${m[1].toLowerCase()} matches snapshot.`
          : `Claimed swing ${m[1].toLowerCase()} (${parsed.raw}) conflicts with observed ${node.price}.`,
      },
      match
    );
  }

  // FVG / Order Block aggregate counts: snapshot retains only a bounded slice without an
  // explicit complete total, so aggregate counts (including zero/"no active" claims) can
  // neither be confirmed nor contradicted from `.length`.
  const fvgCountRe =
    /\b(?:there\s+are|detected|found|shows?|has)\s+(\d+|no|zero)(?:\s+(?:total|active|open|valid|mitigated|unmitigated|bullish|bearish)){0,2}\s+(?:fair\s+value\s+gaps?|fvgs?)\b/gi;
  for (const m of cleaned.matchAll(fvgCountRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const rawCount = m[1].toLowerCase();
    const claimedCount = rawCount === 'no' || rawCount === 'zero' ? 0 : Number(rawCount);
    pushClaim(
      {
        category: 'structure',
        status: 'unsupported_by_snapshot',
        claimedValue: claimedCount,
        unit: 'count',
        evidencePath: 'structure.fairValueGaps',
        observedValue: null,
        reason:
          'Snapshot retains only a bounded slice of fair value gaps without an explicit complete total, so aggregate FVG counts (including zero counts) cannot be verified or contradicted.',
      },
      false
    );
  }

  const obCountRe =
    /\b(?:there\s+are|detected|found|shows?|has)\s+(\d+|no|zero)(?:\s+(?:total|active|open|valid|mitigated|unmitigated|bullish|bearish)){0,2}\s+(?:order\s+blocks?|obs?)\b/gi;
  for (const m of cleaned.matchAll(obCountRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const rawCount = m[1].toLowerCase();
    const claimedCount = rawCount === 'no' || rawCount === 'zero' ? 0 : Number(rawCount);
    pushClaim(
      {
        category: 'structure',
        status: 'unsupported_by_snapshot',
        claimedValue: claimedCount,
        unit: 'count',
        evidencePath: 'structure.orderBlocks',
        observedValue: null,
        reason:
          'Snapshot retains only a bounded slice of order blocks without an explicit complete total, so aggregate Order Block counts (including zero counts) cannot be verified or contradicted.',
      },
      false
    );
  }

  // Individual retained FVG / Order Block entry claims: positive match only if present
  // in the retained slice; absence never establishes non-existence (fail unsupported).
  const singleZoneRe =
    /\b(?:there\s+is\s+(?:a|an)\s+|shows?\s+(?:a|an)\s+)(bullish|bearish)\s+(fair\s+value\s+gap|fvg|order\s+block|ob)\s+(?:between|from|at)\s+\$?([\d,]+(?:\.\d+)?)(?:\s*(?:and|to|-|–)\s*\$?([\d,]+(?:\.\d+)?))?/gi;
  for (const m of cleaned.matchAll(singleZoneRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimedDir = m[1].toUpperCase() as 'BULLISH' | 'BEARISH';
    const isFvg = /^f/i.test(m[2]);
    const label = isFvg ? 'FVG' : 'Order Block';
    const evPath = isFvg ? 'structure.fairValueGaps' : 'structure.orderBlocks';
    const p1 = parseNumericToken(m[3]);
    const p2 = m[4] ? parseNumericToken(m[4]) : null;
    if (!p1) continue;

    const entries = isFvg ? snapshot.structure.fairValueGaps : snapshot.structure.orderBlocks;
    const matched = entries.find((entry) => {
      if (entry.direction !== claimedDir) return false;
      if (p2) {
        return (
          (numbersMatchAtPrecision(p1, entry.low) && numbersMatchAtPrecision(p2, entry.high)) ||
          (numbersMatchAtPrecision(p1, entry.high) && numbersMatchAtPrecision(p2, entry.low))
        );
      }
      return (
        numbersMatchAtPrecision(p1, entry.low) ||
        numbersMatchAtPrecision(p1, entry.high) ||
        (p1.value >= entry.low && p1.value <= entry.high)
      );
    });

    const claimedText = p2
      ? `${claimedDir} ${label} ${p1.raw}-${p2.raw}`
      : `${claimedDir} ${label} @ ${p1.raw}`;

    if (matched) {
      pushClaim(
        {
          category: 'structure',
          status: 'supported_by_snapshot',
          claimedValue: claimedText,
          unit: 'price',
          evidencePath: evPath,
          observedValue: `${matched.direction} ${label} ${matched.low}-${matched.high}`,
          reason: `Matching retained ${label} entry exists in snapshot.`,
        },
        true
      );
    } else {
      pushClaim(
        {
          category: 'structure',
          status: 'unsupported_by_snapshot',
          claimedValue: claimedText,
          unit: 'price',
          evidencePath: evPath,
          observedValue: null,
          reason: `No matching ${label} entry was found in the bounded snapshot slice; absence from a capped slice does not prove non-existence.`,
        },
        false
      );
    }
  }

  // --------------------------------------------------------------------------
  // 6. Higher-Timeframe Confluence
  // --------------------------------------------------------------------------
  const htfRe =
    /\b(?:higher[- ]timeframe|htf)(?:\s+confluence)?\s+(?:is\s+(?:verified\s+(?:as\s+)?|confirmed\s+(?:as\s+)?)?|confirms?\s+)(bullish|bearish|aligned|neutral|mixed|consolidat\w*|uptrend|downtrend|unavailable)\b/gi;
  for (const m of cleaned.matchAll(htfRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimedRaw = m[1].toLowerCase();
    const htf = snapshot.structure.higherTimeframeConfluence;

    if (claimedRaw === 'unavailable') {
      const match = !htf.verified || !htf.status;
      pushClaim(
        {
          category: 'htf_confluence',
          status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
          claimedValue: 'unavailable',
          unit: 'label',
          evidencePath: 'structure.higherTimeframeConfluence',
          observedValue: htf.verified ? htf.status : 'unavailable',
          reason: match
            ? 'Snapshot confirms higher-timeframe confluence is unavailable or unverified.'
            : 'Snapshot contains verified higher-timeframe confluence.',
        },
        match
      );
      continue;
    }

    if (!htf.verified || !htf.status?.trim()) {
      pushClaim(
        {
          category: 'htf_confluence',
          status: 'unsupported_by_snapshot',
          claimedValue: claimedRaw,
          unit: 'label',
          evidencePath: 'structure.higherTimeframeConfluence',
          observedValue: htf.status ?? null,
          reason: 'Higher-timeframe confluence is unverified or unavailable in the snapshot.',
        },
        false
      );
      continue;
    }

    const statusLower = htf.status.toLowerCase();
    const isClaimBull = claimedRaw === 'bullish' || claimedRaw === 'uptrend';
    const isClaimBear = claimedRaw === 'bearish' || claimedRaw === 'downtrend';
    const isObsBull = statusLower.includes('bull');
    const isObsBear = statusLower.includes('bear');
    const match =
      (isClaimBull && isObsBull) ||
      (isClaimBear && isObsBear) ||
      (!isClaimBull && !isClaimBear && statusLower.includes(claimedRaw));

    pushClaim(
      {
        category: 'htf_confluence',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimedRaw,
        unit: 'label',
        evidencePath: 'structure.higherTimeframeConfluence',
        observedValue: htf.status,
        reason: match
          ? 'Verified higher-timeframe confluence supports the claim.'
          : `Claimed HTF state "${claimedRaw}" conflicts with verified snapshot status "${htf.status}".`,
      },
      match
    );
  }

  // --------------------------------------------------------------------------
  // 7. Order Flow & Volume
  // --------------------------------------------------------------------------
  const cvdRe =
    /\bcvd\s+(?:is|was|reads|stands\s+at)(?:\s+(positive|negative|neutral|available|connected))?(?:\s+(?:at\s+)?([+\-−]?\$?\d[\d,]*(?:\.\d+)?))?/gi;
  for (const m of cleaned.matchAll(cvdRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const label = m[1]?.toLowerCase() ?? null;
    const numRaw = m[2] ?? null;
    if (!label && !numRaw) continue;
    const parsed = numRaw ? parseNumericToken(numRaw) : null;
    const of = snapshot.orderFlow;

    if (!of.cvdAvailable || !of.takerVolumeVerified || of.cvd === null) {
      pushClaim(
        {
          category: 'order_flow',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed ? parsed.value : label,
          unit: parsed ? 'volume' : 'label',
          evidencePath: 'orderFlow.cvd',
          observedValue: null,
          reason: !of.takerVolumeVerified
            ? 'Taker-volume verification is unavailable, so CVD claims cannot be supported.'
            : 'CVD is unavailable in the snapshot.',
        },
        false
      );
      continue;
    }

    const numMatch = parsed ? numbersMatchAtPrecision(parsed, of.cvd) : true;
    const signMatch =
      !label ||
      label === 'available' ||
      label === 'connected' ||
      (label === 'positive' && of.cvd > 0) ||
      (label === 'negative' && of.cvd < 0) ||
      (label === 'neutral' && of.cvd === 0);
    const match = numMatch && signMatch;

    pushClaim(
      {
        category: 'order_flow',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: parsed ? parsed.value : label,
        unit: parsed ? 'volume' : 'label',
        evidencePath: 'orderFlow.cvd',
        observedValue: of.cvd,
        reason: match
          ? 'CVD claim matches verified snapshot CVD.'
          : `Claimed CVD conflicts with verified snapshot CVD (${of.cvd}).`,
      },
      match
    );
  }

  // Taker volume verification claim
  if (/\btaker[- ]volume\s+is\s+verified\b/i.test(cleaned)) {
    const ok = snapshot.orderFlow.takerVolumeVerified;
    pushClaim(
      {
        category: 'order_flow',
        status: ok ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: true,
        unit: 'boolean',
        evidencePath: 'orderFlow.takerVolumeVerified',
        observedValue: ok,
        reason: ok
          ? 'Snapshot confirms taker volume is verified.'
          : 'Snapshot shows taker volume is not verified.',
      },
      ok
    );
  }

  // Volume Profile POC / VAH / VAL
  const vpRe =
    /\b(?:volume\s+profile\s+)?(poc|vah|val|point\s+of\s+control)\s+(?:is|was|at|sits\s+at|=)\s+([+\-−]?\$?\d[\d,]*(?:\.\d+)?%?)/gi;
  for (const m of cleaned.matchAll(vpRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const rawKey = m[1].toLowerCase();
    const key: 'poc' | 'vah' | 'val' =
      rawKey === 'point of control' || rawKey === 'poc' ? 'poc' : (rawKey as 'vah' | 'val');
    const parsed = parseNumericToken(m[2]);
    if (!parsed) continue;
    const vp = snapshot.orderFlow.volumeProfile;
    const evPath = `orderFlow.volumeProfile.${key}`;

    if (parsed.hasPercent) {
      pushClaim(
        {
          category: 'order_flow',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed.raw,
          unit: 'percent',
          evidencePath: evPath,
          observedValue: vp ? vp[key] : null,
          reason: `Percentage unit cannot verify Volume Profile ${key.toUpperCase()} price.`,
        },
        false
      );
      continue;
    }

    if (!snapshot.orderFlow.volumeProfileAvailable || !vp) {
      pushClaim(
        {
          category: 'order_flow',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed.value,
          unit: 'price',
          evidencePath: 'orderFlow.volumeProfile',
          observedValue: null,
          reason: 'Volume Profile evidence is unavailable in the snapshot.',
        },
        false
      );
      continue;
    }

    if (
      /\bverified\s+exchange(?:-traded)?\s+volume\b/i.test(cleaned) &&
      !(snapshot.marketData.volumeUnitVerified && snapshot.dataQuality.volumeUnitVerified)
    ) {
      pushClaim(
        {
          category: 'order_flow',
          status: 'unsupported_by_snapshot',
          claimedValue: parsed.value,
          unit: 'price',
          evidencePath: 'dataQuality.volumeUnitVerified',
          observedValue: false,
          reason: 'Volume Profile level cannot be presented as verified exchange-traded volume because volume units are unverified.',
        },
        false
      );
      continue;
    }

    const observed = vp[key];
    const match = numbersMatchAtPrecision(parsed, observed);
    pushClaim(
      {
        category: 'order_flow',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: parsed.value,
        unit: 'price',
        evidencePath: evPath,
        observedValue: observed,
        reason: match
          ? `Volume Profile ${key.toUpperCase()} matches snapshot.`
          : `Claimed Volume Profile ${key.toUpperCase()} (${parsed.raw}) conflicts with observed ${observed}.`,
      },
      match
    );
  }

  // Live L2 depth availability & resting order-book walls
  const l2Re =
    /\b(?:live\s+)?(?:l2|level\s*2|order[- ]book)\s+depth\s+is\s+(connected|available|live|active|unavailable|disconnected|not\s+available)\b/gi;
  for (const m of cleaned.matchAll(l2Re)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const state = m[1].toLowerCase();
    const claimsAvailable =
      state === 'connected' || state === 'available' || state === 'live' || state === 'active';
    const observed = snapshot.orderFlow.liveDepthAvailable;
    const match = claimsAvailable === observed;
    pushClaim(
      {
        category: 'order_flow',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimsAvailable,
        unit: 'boolean',
        evidencePath: 'orderFlow.liveDepthAvailable',
        observedValue: observed,
        reason: match
          ? 'L2 depth availability claim matches snapshot.'
          : claimsAvailable
            ? 'Live L2 depth is unavailable in the snapshot.'
            : 'Live L2 depth is available in the snapshot.',
      },
      match
    );
  }

  if (
    /\b(?:resting|visible)\s+(?:bid|ask|buy|sell|liquidity|order[- ]book)\s+walls?\b/i.test(cleaned) &&
    !snapshot.orderFlow.liveDepthAvailable
  ) {
    pushClaim(
      {
        category: 'order_flow',
        status: 'unsupported_by_snapshot',
        claimedValue: 'resting_orderbook_wall',
        unit: 'label',
        evidencePath: 'orderFlow.liveDepthAvailable',
        observedValue: false,
        reason: 'Resting order-book wall claims cannot be supported when live L2 depth is unavailable.',
      },
      false
    );
  }

  // Footprint availability
  const fpRe =
    /\bfootprint(?:\s+data)?\s+is\s+(connected|available|live|active|unavailable|not\s+available)\b/gi;
  for (const m of cleaned.matchAll(fpRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const state = m[1].toLowerCase();
    const claimsAvailable =
      state === 'connected' || state === 'available' || state === 'live' || state === 'active';
    const observed = snapshot.orderFlow.footprintAvailable;
    const match = claimsAvailable === observed;
    pushClaim(
      {
        category: 'order_flow',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimsAvailable,
        unit: 'boolean',
        evidencePath: 'orderFlow.footprintAvailable',
        observedValue: observed,
        reason: match
          ? 'Footprint availability claim matches snapshot.'
          : 'Footprint availability claim conflicts with snapshot.',
      },
      match
    );
  }

  // Verified exchange volume semantics claim
  if (
    /\bvolume\s+is\s+verified\s+exchange(?:[- ]traded)?\s+volume\b/i.test(cleaned) &&
    !(snapshot.marketData.volumeUnitVerified && snapshot.dataQuality.volumeUnitVerified)
  ) {
    pushClaim(
      {
        category: 'order_flow',
        status: 'contradicted_by_snapshot',
        claimedValue: true,
        unit: 'boolean',
        evidencePath: 'dataQuality.volumeUnitVerified',
        observedValue: false,
        reason: 'Volume units are not independently verified in the snapshot.',
      },
      false
    );
  }

  // --------------------------------------------------------------------------
  // 8. Data Quality & Feed Status
  // --------------------------------------------------------------------------
  const barCountRe = /\b(\d[\d,]*)\s+(loaded|completed|closed)\s+(?:bars|candles)\b/gi;
  for (const m of cleaned.matchAll(barCountRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const parsed = parseNumericToken(m[1]);
    if (!parsed) continue;
    const isLoaded = m[2].toLowerCase() === 'loaded';
    const observed = isLoaded ? snapshot.marketData.barCount : snapshot.marketData.closedBarCount;
    const evPath = isLoaded ? 'marketData.barCount' : 'marketData.closedBarCount';
    const match = parsed.value === observed;
    pushClaim(
      {
        category: 'data_quality',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: parsed.value,
        unit: 'count',
        evidencePath: evPath,
        observedValue: observed,
        reason: match
          ? `${isLoaded ? 'Loaded' : 'Completed'} bar count matches snapshot.`
          : `Claimed bar count (${parsed.value}) conflicts with snapshot (${observed}).`,
      },
      match
    );
  }

  const missingRe = /\b(\d+|no)\s+missing\s+(?:bars|candles)\b/gi;
  for (const m of cleaned.matchAll(missingRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimedCount = m[1].toLowerCase() === 'no' ? 0 : Number(m[1]);
    const observed = snapshot.marketData.missingBars;
    const match = claimedCount === observed;
    pushClaim(
      {
        category: 'data_quality',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimedCount,
        unit: 'count',
        evidencePath: 'marketData.missingBars',
        observedValue: observed,
        reason: match
          ? 'Missing-bar count matches snapshot.'
          : `Claimed missing-bar count (${claimedCount}) conflicts with snapshot (${observed}).`,
      },
      match
    );
  }

  const dupRe = /\b(\d+|no)\s+duplicate\s+timestamps?\b/gi;
  for (const m of cleaned.matchAll(dupRe)) {
    const matchIdx = m.index ?? 0;
    if (hasConditionalBeforeIndex(cleaned, matchIdx)) continue;
    const claimedCount = m[1].toLowerCase() === 'no' ? 0 : Number(m[1]);
    const observed = snapshot.marketData.duplicateTimestamps;
    const match = claimedCount === observed;
    pushClaim(
      {
        category: 'data_quality',
        status: match ? 'supported_by_snapshot' : 'contradicted_by_snapshot',
        claimedValue: claimedCount,
        unit: 'count',
        evidencePath: 'marketData.duplicateTimestamps',
        observedValue: observed,
        reason: match
          ? 'Duplicate-timestamp count matches snapshot.'
          : `Claimed duplicate timestamps (${claimedCount}) conflicts with snapshot (${observed}).`,
      },
      match
    );
  }

  // Live / real-time / real-exchange claims vs synthetic, delayed/EOD, historical, replay, freshness
  const claimsLiveOrRealExchange =
    /\b(?:this\s+(?:is|feed\s+is)|data\s+is|streaming|using|connected\s+to)\s+(?:a\s+)?(?:live|real[- ]time|real[- ]exchange|live\s+exchange)\b/i.test(
      cleaned
    ) && !/\b(?:not|isn't|no|never)\s+(?:a\s+)?(?:live|real[- ]time|real[- ]exchange)\b/i.test(cleaned);

  if (claimsLiveOrRealExchange) {
    const md = snapshot.marketData;
    const actuallyLive =
      md.mode === 'live' &&
      md.isLive &&
      !md.isDemoSynthetic &&
      !md.isDelayedOrEod &&
      !md.isHistorical &&
      !md.isReplay;
    const isFresh = md.freshnessBand === 'within_expected_interval';

    if (md.isDemoSynthetic) {
      pushClaim(
        {
          category: 'data_quality',
          status: 'contradicted_by_snapshot',
          claimedValue: 'live_real_exchange',
          unit: 'label',
          evidencePath: 'marketData.isDemoSynthetic',
          observedValue: true,
          reason: 'Synthetic/demo data cannot support a live or real-exchange data claim.',
        },
        false
      );
    } else if (md.isDelayedOrEod) {
      pushClaim(
        {
          category: 'data_quality',
          status: 'contradicted_by_snapshot',
          claimedValue: 'live_real_time',
          unit: 'label',
          evidencePath: 'marketData.isDelayedOrEod',
          observedValue: true,
          reason: 'Delayed or EOD data cannot support an unqualified live/real-time claim.',
        },
        false
      );
    } else if (!actuallyLive) {
      pushClaim(
        {
          category: 'data_quality',
          status: 'contradicted_by_snapshot',
          claimedValue: 'live_real_time',
          unit: 'label',
          evidencePath: 'marketData.mode',
          observedValue: md.mode,
          reason: `Snapshot mode is "${md.mode}" and does not support a live/real-time claim.`,
        },
        false
      );
    } else if (!isFresh) {
      pushClaim(
        {
          category: 'data_quality',
          status:
            md.freshnessBand === 'unavailable'
              ? 'unsupported_by_snapshot'
              : 'contradicted_by_snapshot',
          claimedValue: 'live_and_fresh',
          unit: 'label',
          evidencePath: 'marketData.freshnessBand',
          observedValue: md.freshnessBand,
          reason: `Snapshot freshness classification is "${md.freshnessBand}", so an unqualified fresh real-time claim is not supported.`,
        },
        false
      );
    } else if (
      /\breal[- ]exchange\b|\blive\s+exchange\b/i.test(cleaned) &&
      !md.provenance.verified
    ) {
      pushClaim(
        {
          category: 'data_quality',
          status: 'unsupported_by_snapshot',
          claimedValue: 'verified_real_exchange',
          unit: 'label',
          evidencePath: 'marketData.provenance',
          observedValue: md.provenance.verificationStatus,
          reason: 'Snapshot source provenance is unverified.',
        },
        false
      );
    } else {
      pushClaim(
        {
          category: 'data_quality',
          status: 'supported_by_snapshot',
          claimedValue: 'live_real_time',
          unit: 'label',
          evidencePath: 'marketData.mode',
          observedValue: md.mode,
          reason: 'Snapshot mode is live and freshness is within expected interval.',
        },
        true
      );
    }
  }

  return { claims, outOfScope: claims.length === 0 };
}

/**
 * Pure deterministic targeted claim-to-evidence verifier.
 * Inspects identifiable chart-specific factual claims in `responseText` against
 * a validated `ChartEvidenceSnapshot`. Never mutates inputs.
 */
export function verifyClaimsAgainstSnapshot(
  responseText: string,
  snapshot: ChartEvidenceSnapshot | null
): ClaimVerificationReport {
  if (!snapshot) {
    return {
      schemaVersion: CLAIM_VERIFIER_SCHEMA_VERSION,
      snapshotId: null,
      coverage: 'unavailable',
      verificationPerformed: false,
      inspectedCount: 0,
      supportedCount: 0,
      contradictedCount: 0,
      unsupportedCount: 0,
      skippedOutOfScopeSentenceCount: 0,
      truncatedClaims: false,
      claims: [],
      limitations: [
        'No validated chart evidence snapshot was available for claim verification.',
        ...DEFAULT_LIMITATIONS,
      ],
    };
  }

  const inputCharTruncated = responseText.length > CLAIM_VERIFIER_LIMITS.maxInputChars;
  const boundedText = inputCharTruncated
    ? responseText.slice(0, CLAIM_VERIFIER_LIMITS.maxInputChars)
    : responseText;

  const segments = segmentResponseText(boundedText);
  const claims: ClaimVerificationEntry[] = [];
  let claimSeq = 0;
  let skippedOutOfScopeSentenceCount = 0;
  let truncatedClaims = inputCharTruncated;
  let processedSentences = 0;

  const nextId = () => `clm_${++claimSeq}`;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.kind !== 'prose') {
      if (seg.kind === 'code_fence' || seg.kind === 'quote') {
        skippedOutOfScopeSentenceCount++;
      }
      continue;
    }
    if (processedSentences >= CLAIM_VERIFIER_LIMITS.maxSentences) {
      truncatedClaims = true;
      break;
    }
    processedSentences++;

    const extracted = extractClaimsFromSentence(seg.raw, seg.index, snapshot, nextId);
    if (extracted.outOfScope) {
      skippedOutOfScopeSentenceCount++;
      continue;
    }
    for (const c of extracted.claims) {
      if (claims.length >= CLAIM_VERIFIER_LIMITS.maxClaims) {
        truncatedClaims = true;
        break;
      }
      claims.push(c);
    }
    if (truncatedClaims) break;
  }

  let supportedCount = 0;
  let contradictedCount = 0;
  let unsupportedCount = 0;
  for (const c of claims) {
    if (c.status === 'supported_by_snapshot') supportedCount++;
    else if (c.status === 'contradicted_by_snapshot') contradictedCount++;
    else unsupportedCount++;
  }

  const limitations = [...DEFAULT_LIMITATIONS];
  if (truncatedClaims) {
    limitations.push(
      'Verification limits were reached before the entire response could be inspected; the full audited response must be withheld.'
    );
  }

  return {
    schemaVersion: CLAIM_VERIFIER_SCHEMA_VERSION,
    snapshotId: snapshot.snapshotId,
    coverage: 'targeted_partial',
    verificationPerformed: true,
    inspectedCount: claims.length,
    supportedCount,
    contradictedCount,
    unsupportedCount,
    skippedOutOfScopeSentenceCount,
    truncatedClaims,
    claims,
    limitations,
  };
}

/**
 * Conservatively suppresses sentences containing `contradicted_by_snapshot` or
 * `unsupported_by_snapshot` factual claims while preserving supported facts,
 * qualitative interpretations, hypotheses, and code blocks verbatim.
 *
 * User-facing output never includes internal claim IDs, evidence paths, status
 * enums, or snapshot IDs.
 */
export function sanitizeResponseWithClaimAudit(
  responseText: string,
  report: ClaimVerificationReport
): SanitizedResponseResult {
  if (!report.verificationPerformed) {
    return { text: responseText, suppressedCount: 0, allFactualWithheld: false };
  }

  if (report.truncatedClaims) {
    const totalProseSegments = segmentResponseText(responseText).filter(
      (seg) => seg.kind === 'prose' && seg.raw.trim().length > 0
    ).length;
    return {
      text: 'This response exceeded the verification limits, so specific chart statements could not be safely confirmed and the response was withheld. Please ask a shorter, focused question about a specific candle, indicator, or structure level.',
      suppressedCount: Math.max(1, totalProseSegments),
      allFactualWithheld: true,
    };
  }

  const flaggedSentences = new Set<number>();
  for (const claim of report.claims) {
    if (
      claim.status === 'contradicted_by_snapshot' ||
      claim.status === 'unsupported_by_snapshot'
    ) {
      flaggedSentences.add(claim.sentenceIndex);
    }
  }

  if (flaggedSentences.size === 0) {
    return { text: responseText, suppressedCount: 0, allFactualWithheld: false };
  }

  const segments = segmentResponseText(responseText);
  const kept: string[] = [];
  let keptProseCount = 0;

  for (const seg of segments) {
    if (flaggedSentences.has(seg.index)) {
      continue;
    }
    kept.push(seg.raw + seg.separatorAfter);
    if (seg.kind === 'prose' && seg.raw.trim().length > 0) {
      keptProseCount++;
    }
  }

  const body = kept.join('').replace(/\n{3,}/g, '\n\n').trim();
  const suppressedCount = flaggedSentences.size;

  if (!body || keptProseCount === 0) {
    return {
      text: 'The current chart evidence cannot verify those specific chart details, so I have withheld the unverified statements. Check the loaded chart data or ask for a general explanation if you would like.',
      suppressedCount,
      allFactualWithheld: true,
    };
  }

  const caveat =
    'Note: Some specific chart claims were withheld because they could not be verified from the currently loaded chart evidence.';

  return {
    text: `${body}\n\n${caveat}`,
    suppressedCount,
    allFactualWithheld: false,
  };
}

/**
 * Produces a bounded, log-safe verification summary without raw chart evidence
 * or response claim text.
 */
export function summarizeClaimVerification(
  report: ClaimVerificationReport | null,
  meta: {
    audited: boolean;
    snapshotId: string | null;
    suppressedSentenceCount?: number;
    skipReason?: string;
  }
): ClaimVerificationSummary {
  if (!report?.verificationPerformed) {
    return {
      snapshotId: meta.snapshotId,
      coverage: 'unavailable',
      inspectedCount: 0,
      supportedCount: 0,
      contradictedCount: 0,
      unsupportedCount: 0,
      suppressedSentenceCount: 0,
      skippedOutOfScopeSentenceCount: 0,
      truncatedClaims: false,
      audited: false,
      ...(meta.skipReason ? { skipReason: meta.skipReason } : {}),
    };
  }
  return {
    snapshotId: report.snapshotId,
    coverage: report.coverage,
    inspectedCount: report.inspectedCount,
    supportedCount: report.supportedCount,
    contradictedCount: report.contradictedCount,
    unsupportedCount: report.unsupportedCount,
    suppressedSentenceCount: meta.suppressedSentenceCount ?? 0,
    skippedOutOfScopeSentenceCount: report.skippedOutOfScopeSentenceCount,
    truncatedClaims: report.truncatedClaims,
    audited: meta.audited,
    ...(meta.skipReason ? { skipReason: meta.skipReason } : {}),
  };
}
