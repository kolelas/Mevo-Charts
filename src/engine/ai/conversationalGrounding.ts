/**
 * MEVO CHARTS — Batch 4.5E: Conversational Grounding & Output Hygiene
 *
 * Pure, deterministic helpers that keep multi-turn follow-ups grounded in the
 * latest valid chart evidence, compare cleanly against a validated previous
 * conversation snapshot, resolve ambiguity only when relevant prior context
 * exists, distinguish observations from interpretations, and scrub internal
 * metadata without altering factual or epistemic meaning.
 */

import {
  compareChartEvidenceSnapshots,
  type ChartEvidenceSnapshot,
} from './chartEvidenceSnapshot.ts';
import type { CoordinatedSpecialistEvidenceResult } from './specialistEvidenceCoordinator.ts';
import type { SnapshotDiffDimension } from './staleEvidenceGuard.ts';

export type FollowUpKind =
  | 'why'
  | 'explain_that'
  | 'previous_candle'
  | 'compare_levels'
  | 'does_that_change'
  | 'strongest_evidence'
  | 'what_changed'
  | 'general_educational'
  | 'none';

export interface FollowUpResolution {
  kind: FollowUpKind;
  detected: boolean;
  referencedPreviousAnswer: boolean;
  previousChartChanged: boolean;
  comparisonAvailable: boolean;
  comparisonUnavailable: boolean;
  changedDimensions: SnapshotDiffDimension[];
  userChangeNote: string | null;
  promptGuidance: string;
}

export interface GroundingSanitizationResult {
  text: string;
  redactedTokenCount: number;
}

export interface BoundedSnapshotCache {
  get(conversationId: string): ChartEvidenceSnapshot | null;
  set(conversationId: string, snapshot: ChartEvidenceSnapshot): void;
  delete(conversationId: string): void;
  size(): number;
}

/**
 * Bounded per-conversation LRU cache for prior validated snapshots used strictly
 * for historical comparison (never as evidence for current chart claims).
 */
export function createBoundedSnapshotCache(maxEntries = 12): BoundedSnapshotCache {
  const cap = Math.max(1, maxEntries);
  const store = new Map<string, ChartEvidenceSnapshot>();
  return {
    get(conversationId: string): ChartEvidenceSnapshot | null {
      const hit = store.get(conversationId);
      if (!hit) return null;
      // Refresh LRU position
      store.delete(conversationId);
      store.set(conversationId, hit);
      return hit;
    },
    set(conversationId: string, snapshot: ChartEvidenceSnapshot): void {
      store.delete(conversationId);
      store.set(conversationId, snapshot);
      if (store.size > cap) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) store.delete(oldestKey);
      }
    },
    delete(conversationId: string): void {
      store.delete(conversationId);
    },
    size(): number {
      return store.size;
    },
  };
}

/**
 * Persists a conversation's latest validated snapshot strictly after a non-stale,
 * non-aborted, non-superseded turn completes. Returns `true` when written.
 */
export function recordAcceptedTurnSnapshot(params: {
  cache: BoundedSnapshotCache;
  conversationId: string;
  snapshot: ChartEvidenceSnapshot | null;
  staleSuppressed: boolean;
  aborted: boolean;
  superseded?: boolean;
}): boolean {
  if (params.staleSuppressed || params.aborted || params.superseded || !params.snapshot) {
    return false;
  }
  params.cache.set(params.conversationId, params.snapshot);
  return true;
}

const GENERAL_EDUCATIONAL_RE =
  /^\s*(?:what\s+(?:is|are|does)|how\s+(?:is|are|does|do)|explain\s+(?:the\s+concept\s+of|how|what)|define)\s+(?:an?\s+|the\s+)?(?:rsi|ema|sma|macd|vwap|atr|adx|bollinger|supertrend|stochastic|fvg|fair\s+value\s+gap|order\s+block|bos|choch|cvd|volume\s+profile|poc|vah|val|support|resistance|fibonacci|divergence|sharpe\s+ratio|drawdown|liquidity|market\s+structure|ichimoku|donchian)\b/i;

const WHY_RE = /^\s*why(?:\s+is\s+that|\s+so|\s+not|\s+does\s+that)?[.!?]*$/i;
const EXPLAIN_THAT_RE = /^\s*(?:explain|elaborate\s+on|clarify)\s+(?:that|this|it|your\s+(?:last\s+)?answer|what\s+you\s+just\s+said)[.!?]*$/i;
const PREV_CANDLE_RE = /\b(?:what\s+about|check|compare|show|describe)\s+(?:the\s+)?(?:previous|prior|preceding)\s+(?:candle|bar)\b/i;
const COMPARE_LEVELS_RE = /\bcompare\s+(?:(?:those|these|the\s+two|them)\s*(?:levels|zones|prices|highs|lows)?|(?:the\s+)?(?:current|latest)\s+and\s+(?:previous|prior)\s+(?:levels|zones|prices))\b/i;
const DOES_THAT_CHANGE_RE = /\b(?:does\s+(?:that|this|it)\s+change\s+(?:the\s+)?(?:analysis|view|bias|setup|conclusion)|is\s+(?:the\s+)?(?:previous|prior)\s+(?:conclusion|analysis|reading|view)\s+still\s+valid)\b/i;
const STRONGEST_EVIDENCE_RE = /\bwhat(?:'s|\s+is)\s+(?:the\s+)?strongest\s+(?:evidence|signal|support|argument)\b/i;
const WHAT_CHANGED_RE = /\b(?:what\s+(?:has\s+)?changed\s+(?:since|from)\s+(?:the\s+)?(?:last|previous|prior)\s+(?:analysis|answer|update|reading)|why\s+did\s+(?:the\s+)?(?:previous|prior)\s+(?:reading|analysis|value)\s+change)\b/i;

const ANALYTICAL_CONTEXT_RE =
  /\b(candle|bar|close|open|high|low|rsi|ema|sma|macd|vwap|atr|adx|bollinger|supertrend|stoch|fvg|order\s+block|bos|choch|mss|cvd|delta|volume\s+profile|poc|vah|val|support|resistance|zone|level|trend|uptrend|downtrend|bullish|bearish|momentum|volatility|liquidity|divergence|breakout|breakdown|structure|order\s*flow|timeframe|indicator|signal|analysis|reading|conclusion)\b/i;

const NAMED_LEVEL_TERMS_RE =
  /\b(support|resistance|poc|vah|val|swing\s+high|swing\s+low|daily\s+high|daily\s+low|session\s+high|session\s+low|supply|demand|order\s+block|fvg|entry|stop|target|vwap)\b/gi;

const PRICE_NUMBER_RE = /\b\d[\d,]*(?:\.\d+)?\b/g;

function formatDimensionListForUser(dims: readonly SnapshotDiffDimension[]): string {
  const labels: string[] = [];
  const add = (l: string) => {
    if (!labels.includes(l)) labels.push(l);
  };
  for (const d of dims) {
    if (d === 'symbol') add('symbol');
    else if (d === 'timeframe') add('timeframe');
    else if (d === 'marketType' || d === 'exchange') add('market/contract');
    else if (d === 'chartType' || d === 'mode' || d === 'replay') add('chart mode');
    else if (d === 'bars' || d === 'completedBar' || d === 'formingBar') add('candle data');
    else if (d === 'indicators') add('indicators');
    else if (d === 'drawings' || d === 'overlays' || d === 'structure') {
      add('structure/drawings/overlays');
    } else if (d === 'orderFlow') add('volume/order flow');
    else if (d === 'freshness' || d === 'dataQuality') add('feed freshness/data quality');
    else if (d === 'evidence') add('chart evidence');
  }
  if (labels.length === 0) return 'chart state';
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, 2).join(', ')}, and other chart details`;
}

function hasDistinctLevelReferences(text: string): boolean {
  const foundLevels = new Set<string>();
  const numMatches = text.match(PRICE_NUMBER_RE);
  if (numMatches) {
    for (const m of numMatches) {
      const n = Number(m.replace(/,/g, ''));
      if (Number.isFinite(n)) foundLevels.add(`n:${n}`);
    }
  }
  const termMatches = text.match(NAMED_LEVEL_TERMS_RE);
  if (termMatches) {
    for (const t of termMatches) {
      foundLevels.add(`t:${t.toLowerCase().replace(/\s+/g, '_')}`);
    }
  }
  return foundLevels.size >= 2;
}

/**
 * Classifies natural follow-up questions and compares against a validated prior
 * snapshot (when supplied) strictly for historical context.
 */
export function detectAndResolveFollowUp(params: {
  prompt: string;
  history: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>;
  currentSnapshot: ChartEvidenceSnapshot | null;
  previousSnapshot?: ChartEvidenceSnapshot | null;
  previousChartMeta?: { symbol?: string; timeframe?: string; marketType?: string } | null;
}): FollowUpResolution {
  const text = params.prompt.trim();
  const hasHistory = params.history.some((m) => m.role === 'assistant' && m.text.trim().length > 0);

  let kind: FollowUpKind = 'none';
  if (WHY_RE.test(text)) kind = 'why';
  else if (EXPLAIN_THAT_RE.test(text)) kind = 'explain_that';
  else if (PREV_CANDLE_RE.test(text)) kind = 'previous_candle';
  else if (COMPARE_LEVELS_RE.test(text)) kind = 'compare_levels';
  else if (DOES_THAT_CHANGE_RE.test(text)) kind = 'does_that_change';
  else if (STRONGEST_EVIDENCE_RE.test(text)) kind = 'strongest_evidence';
  else if (WHAT_CHANGED_RE.test(text)) kind = 'what_changed';
  else if (GENERAL_EDUCATIONAL_RE.test(text)) kind = 'general_educational';

  const referencedPreviousAnswer =
    kind === 'why' ||
    kind === 'explain_that' ||
    kind === 'compare_levels' ||
    kind === 'does_that_change' ||
    kind === 'what_changed' ||
    kind === 'strongest_evidence';

  const wantsHistoricalComparison =
    kind === 'what_changed' ||
    kind === 'does_that_change' ||
    (kind === 'compare_levels' && /\b(?:current|latest)\s+and\s+(?:previous|prior)\b/i.test(text));

  let previousChartChanged = false;
  let comparisonAvailable = false;
  let changedDimensions: SnapshotDiffDimension[] = [];

  if (params.currentSnapshot && params.previousSnapshot) {
    comparisonAvailable = true;
    const diff = compareChartEvidenceSnapshots(params.previousSnapshot, params.currentSnapshot);
    if (!diff.sameState) {
      previousChartChanged = true;
      changedDimensions = [...diff.changedDimensions];
    }
  } else if (params.currentSnapshot && params.previousChartMeta) {
    const prevSym = params.previousChartMeta.symbol?.trim().toUpperCase();
    const prevTf = params.previousChartMeta.timeframe?.trim().toLowerCase();
    const prevMkt = params.previousChartMeta.marketType?.trim().toLowerCase();
    if (prevSym || prevTf || prevMkt) {
      if (prevSym && prevSym !== params.currentSnapshot.identity.symbol.toUpperCase()) {
        previousChartChanged = true;
        changedDimensions.push('symbol');
      }
      if (prevTf && prevTf !== params.currentSnapshot.identity.timeframe.toLowerCase()) {
        previousChartChanged = true;
        changedDimensions.push('timeframe');
      }
      if (prevMkt && prevMkt !== params.currentSnapshot.identity.marketType.toLowerCase()) {
        previousChartChanged = true;
        changedDimensions.push('marketType');
      }
    }
  }

  const comparisonUnavailable = wantsHistoricalComparison && !comparisonAvailable;

  const userChangeNote =
    referencedPreviousAnswer && previousChartChanged
      ? `Note: the chart changed since the previous analysis (${formatDimensionListForUser(changedDimensions)}), so that earlier reading may no longer apply. Current facts come strictly from the current chart state.`
      : comparisonUnavailable
        ? 'No previous validated chart snapshot is available for a precise cross-turn comparison.'
        : null;

  let promptGuidance = '';
  if (kind === 'general_educational') {
    promptGuidance =
      'General educational question: explain the concept clearly without requiring live chart data or blocking the answer. If you do not reference the live chart, keep it purely conceptual.';
  } else if (kind === 'previous_candle') {
    promptGuidance =
      'The user is asking about the prior completed candle specifically. Ground the reply in the prior completed candle values, not the latest completed candle or the forming candle.';
  } else if (comparisonUnavailable) {
    promptGuidance =
      'The user asked to compare against the previous analysis, but no previous validated chart snapshot is available. State plainly that a precise comparison against the prior chart state cannot be established — do not pretend a comparison was performed — and describe only the current chart state.';
  } else if (kind === 'what_changed') {
    promptGuidance = previousChartChanged
      ? `Historical comparison context ONLY (never use previous values as current facts): the chart changed since the previous turn (${formatDimensionListForUser(changedDimensions)}). Explain what changed clearly and base current conclusions strictly on the current chart state.`
      : 'Historical comparison shows the validated chart state is unchanged relative to the previous snapshot. State plainly that no material chart details changed.';
  } else if (referencedPreviousAnswer && hasHistory) {
    promptGuidance = previousChartChanged
      ? `The user references the previous answer, but the chart has changed (${formatDimensionListForUser(changedDimensions)}). State clearly that the earlier reading may no longer apply and ground current facts strictly in the latest chart state.`
      : comparisonAvailable
        ? 'Resolve the follow-up reference directly using the prior conversation turn and current chart evidence (the validated chart state is unchanged since the last snapshot).'
        : 'Resolve the follow-up reference directly using the prior conversation turn and the current chart evidence without asking the user to repeat details already shared.';
  }

  return {
    kind,
    detected: kind !== 'none',
    referencedPreviousAnswer,
    previousChartChanged,
    comparisonAvailable,
    comparisonUnavailable,
    changedDimensions,
    userChangeNote,
    promptGuidance,
  };
}

/**
 * Checks whether a prompt contains an unresolvable ambiguous reference requiring a
 * minimal clarification question. Only treats RELEVANT recent history (bounded to
 * the last 4 messages) as resolving a reference — unrelated chat never suppresses
 * needed clarification.
 */
export function detectAmbiguousReferenceNeedingClarification(params: {
  prompt: string;
  history: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>;
  hasPendingClarification?: boolean;
}): { needsClarification: boolean; question: string | null } {
  if (params.hasPendingClarification) {
    return { needsClarification: false, question: null };
  }

  const text = params.prompt.trim();
  const recent = params.history.slice(-4);
  const recentAssistantTexts = recent
    .filter((m) => m.role === 'assistant' && m.text.trim().length > 0)
    .map((m) => m.text.trim());
  const hasRelevantAssistantObservation = recentAssistantTexts.some((t) =>
    ANALYTICAL_CONTEXT_RE.test(t)
  );

  if (WHY_RE.test(text)) {
    if (hasRelevantAssistantObservation) {
      return { needsClarification: false, question: null };
    }
    return {
      needsClarification: true,
      question: 'Which specific chart reading, indicator, or previous observation are you asking about?',
    };
  }

  if (EXPLAIN_THAT_RE.test(text)) {
    if (hasRelevantAssistantObservation) {
      return { needsClarification: false, question: null };
    }
    return {
      needsClarification: true,
      question: 'Which specific concept, indicator, or chart level would you like me to explain?',
    };
  }

  if (COMPARE_LEVELS_RE.test(text)) {
    // Allow "compare current and previous levels" to be handled by cross-turn grounding
    if (/\b(?:current|latest)\s+and\s+(?:previous|prior)\b/i.test(text)) {
      return { needsClarification: false, question: null };
    }
    const combinedRecent = recent.map((m) => m.text).join(' \n ');
    if (hasDistinctLevelReferences(combinedRecent)) {
      return { needsClarification: false, question: null };
    }
    return {
      needsClarification: true,
      question: 'Which two price levels or zones would you like me to compare?',
    };
  }

  return { needsClarification: false, question: null };
}

/**
 * Formats compact, natural-language conversational grounding instructions for the
 * system prompt with zero internal identifiers or raw metadata.
 */
export function formatConversationalGroundingContract(params: {
  followUp: FollowUpResolution;
  snapshot: ChartEvidenceSnapshot | null;
  coordination?: CoordinatedSpecialistEvidenceResult | null;
  hasUnverifiedProvenance: boolean;
  isPartialCoverage: boolean;
}): string {
  const lines: string[] = [
    'Conversational Grounding Rules:',
    '- Distinguish clearly between: directly observed chart data, calculated metrics, analytical interpretations, and possible scenarios.',
    '- Never present hypotheses as confirmed facts or treat agreement between analytical perspectives as proof.',
    '- When evidence is missing or unavailable, explain plainly what is missing instead of inventing values.',
  ];

  if (params.hasUnverifiedProvenance) {
    lines.push(
      '- The active feed provenance is unverified or non-live; communicate that limitation plainly without claiming exchange-verified real-time data.'
    );
  }
  if (params.coordination && params.coordination.conflictingFindings.length > 0) {
    lines.push(
      '- Analytical perspectives disagree on at least one point; describe the conflict openly rather than claiming consensus.'
    );
  }
  if (params.coordination && params.coordination.unsupportedFindings.length > 0) {
    lines.push(
      '- Some analytical statements lacked verifiable chart evidence; omit or clearly qualify them rather than stating them as confirmed facts.'
    );
  }
  if (params.isPartialCoverage) {
    lines.push(
      '- Automated chart checks only cover specific factual patterns (partial coverage); never imply every statement was independently verified.'
    );
  }
  if (params.followUp.promptGuidance) {
    lines.push(`- Follow-up context: ${params.followUp.promptGuidance}`);
  }
  lines.push(
    '- Never expose snapshot IDs, claim IDs, finding IDs, internal field paths, raw status labels, request/iteration IDs, or internal validation errors.'
  );
  return lines.join('\n');
}

const INTERNAL_TOKEN_PATTERNS: ReadonlyArray<{ re: RegExp; replacement: string }> = [
  { re: /\bev_[a-f0-9]{10,}(?:_b\d+)?\b/gi, replacement: 'current chart evidence' },
  { re: /\bclm_\d+\b/gi, replacement: '' },
  { re: /\bcsf_(?:v_)?\d+\b/gi, replacement: '' },
  { re: /\breq_[a-zA-Z0-9_-]+_iter\d+\b/gi, replacement: '' },
  {
    re: /\bsupported_by_snapshot\b/gi,
    replacement: 'supported by the available chart evidence',
  },
  {
    re: /\bcontradicted_by_snapshot\b/gi,
    replacement: 'contradicted by the chart evidence',
  },
  {
    re: /\bunsupported_by_snapshot\b/gi,
    replacement: 'unsupported by the chart evidence',
  },
  {
    re: /\btargeted_partial\b/gi,
    replacement: 'partial verification coverage',
  },
  {
    re: /\b(?:marketData|orderFlow|dataQuality|structure|identity|overlays|drawings)\.[a-zA-Z0-9_.[\]=-]+\b/g,
    replacement: 'the chart evidence',
  },
  {
    re: /\bindicators\[uid=[^\]]+\](?:\.[a-zA-Z0-9_]+)?/g,
    replacement: 'the active indicator',
  },
];

const EMPTY_SANITIZATION_FALLBACK =
  'Some internal details were omitted from this reply. Please ask about a specific chart reading or concept.';

/**
 * Defense-in-depth sanitizer removing accidental internal metadata tokens from
 * user-facing prose without changing epistemic meaning, while preserving fenced
 * code blocks and their exact indentation verbatim.
 */
export function sanitizeUserFacingMetadata(text: string): GroundingSanitizationResult {
  if (!text) return { text: '', redactedTokenCount: 0 };

  let redactedTokenCount = 0;
  const parts = text.split(/(```[\s\S]*?```)/g);
  const cleanedParts = parts.map((part, idx) => {
    // Preserve fenced code blocks verbatim
    if (idx % 2 === 1) return part;
    let out = part;
    for (const rule of INTERNAL_TOKEN_PATTERNS) {
      out = out.replace(rule.re, () => {
        redactedTokenCount++;
        return rule.replacement;
      });
    }
    return out
      .replace(/\(\s*[,;:\s]*\)/g, '')
      .replace(/,\s*,+/g, ',')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/ +([.,;:!?])/g, '$1');
  });

  const joined = cleanedParts.join('').trim();
  const hasMeaningfulContent = /[a-zA-Z0-9]/.test(joined);
  if (!hasMeaningfulContent) {
    return {
      text: redactedTokenCount > 0 ? EMPTY_SANITIZATION_FALLBACK : joined,
      redactedTokenCount,
    };
  }

  return { text: joined, redactedTokenCount };
}
