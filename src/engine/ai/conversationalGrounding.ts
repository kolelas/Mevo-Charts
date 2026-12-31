/**
 * MEVO CHARTS — Batch 4.5E: Conversational Grounding & Output Hygiene
 *
 * Pure, deterministic helpers that keep multi-turn follow-ups grounded in the
 * latest valid chart evidence, distinguish observations from interpretations,
 * handle genuine ambiguity cleanly, and prevent internal metadata from leaking
 * into ordinary user-facing responses.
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
  changedDimensions: SnapshotDiffDimension[];
  userChangeNote: string | null;
  promptGuidance: string;
}

export interface GroundingSanitizationResult {
  text: string;
  redactedTokenCount: number;
}

const GENERAL_EDUCATIONAL_RE =
  /^\s*(?:what\s+(?:is|are|does)|how\s+(?:is|are|does|do)|explain\s+(?:the\s+concept\s+of|how|what)|define)\s+(?:an?\s+|the\s+)?(?:rsi|ema|sma|macd|vwap|atr|adx|bollinger|supertrend|stochastic|fvg|fair\s+value\s+gap|order\s+block|bos|choch|cvd|volume\s+profile|poc|vah|val|support|resistance|fibonacci|divergence|sharpe\s+ratio|drawdown|liquidity|market\s+structure|ichimoku|donchian)\b/i;

const WHY_RE = /^\s*why(?:\s+is\s+that|\s+so|\s+not|\s+does\s+that)?[.!?]*$/i;
const EXPLAIN_THAT_RE = /^\s*(?:explain|elaborate\s+on|clarify)\s+(?:that|this|it|your\s+(?:last\s+)?answer|what\s+you\s+just\s+said)[.!?]*$/i;
const PREV_CANDLE_RE = /\b(?:what\s+about|check|compare|show|describe)\s+(?:the\s+)?(?:previous|prior|preceding)\s+(?:candle|bar)\b/i;
const COMPARE_LEVELS_RE = /\bcompare\s+(?:those|these|the\s+two|them)\s*(?:levels|zones|prices|highs|lows)?\b/i;
const DOES_THAT_CHANGE_RE = /\bdoes\s+(?:that|this|it)\s+change\s+(?:the\s+)?(?:analysis|view|bias|setup|conclusion)\b/i;
const STRONGEST_EVIDENCE_RE = /\bwhat(?:'s|\s+is)\s+(?:the\s+)?strongest\s+(?:evidence|signal|support|argument)\b/i;
const WHAT_CHANGED_RE = /\bwhat\s+(?:has\s+)?changed\s+(?:since|from)\s+(?:the\s+)?(?:last|previous|prior)\s+(?:analysis|answer|update|reading)\b/i;

function formatDimensionListForUser(dims: readonly SnapshotDiffDimension[]): string {
  const labels: string[] = [];
  const add = (l: string) => {
    if (!labels.includes(l)) labels.push(l);
  };
  for (const d of dims) {
    if (d === 'symbol') add('symbol');
    else if (d === 'timeframe') add('timeframe');
    else if (d === 'marketType' || d === 'exchange') add('market/contract');
    else if (d === 'bars' || d === 'completedBar' || d === 'formingBar') add('candle data');
    else if (d === 'indicators') add('indicators');
    else if (d === 'drawings' || d === 'overlays' || d === 'structure') add('structure/drawings');
    else if (d === 'orderFlow') add('volume/order flow');
    else if (d === 'freshness' || d === 'dataQuality') add('feed freshness/status');
  }
  if (labels.length === 0) return 'chart state';
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, 2).join(', ')}, and other chart details`;
}

/**
 * Classifies natural follow-up questions and compares against prior snapshot/chart
 * state when available so stale earlier answers are never treated as current.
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

  let previousChartChanged = false;
  let changedDimensions: SnapshotDiffDimension[] = [];

  if (params.currentSnapshot && params.previousSnapshot) {
    const diff = compareChartEvidenceSnapshots(params.previousSnapshot, params.currentSnapshot);
    if (!diff.sameState) {
      previousChartChanged = true;
      changedDimensions = [...diff.changedDimensions];
    }
  } else if (params.currentSnapshot && params.previousChartMeta) {
    const prevSym = params.previousChartMeta.symbol?.trim().toUpperCase();
    const prevTf = params.previousChartMeta.timeframe?.trim().toLowerCase();
    const prevMkt = params.previousChartMeta.marketType?.trim().toLowerCase();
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

  const userChangeNote =
    referencedPreviousAnswer && previousChartChanged
      ? `Note: the chart changed since that earlier answer (${formatDimensionListForUser(changedDimensions)}), so that previous reading should not be treated as current.`
      : null;

  let promptGuidance = '';
  if (kind === 'general_educational') {
    promptGuidance =
      'General educational question: explain the concept clearly without requiring live chart data or blocking the answer. If you do not reference the live chart, keep it purely conceptual.';
  } else if (kind === 'previous_candle') {
    promptGuidance =
      'The user is asking about the prior completed candle specifically. Ground the reply in the prior completed candle values, not the latest completed candle or the forming candle.';
  } else if (kind === 'what_changed') {
    promptGuidance = previousChartChanged
      ? `Explicitly compare what changed since the prior analysis (${formatDimensionListForUser(changedDimensions)}) and base conclusions strictly on the current chart state.`
      : 'State plainly whether any material chart details changed relative to the prior analysis using only the currently loaded chart data.';
  } else if (referencedPreviousAnswer && hasHistory) {
    promptGuidance = previousChartChanged
      ? `The user references the previous answer, but the chart has changed (${formatDimensionListForUser(changedDimensions)}). State clearly that the earlier answer may no longer reflect the current chart and ground your response in the latest evidence.`
      : 'Resolve the follow-up reference directly using the prior conversation turn and the current chart evidence without asking the user to repeat details already shared.';
  }

  return {
    kind,
    detected: kind !== 'none',
    referencedPreviousAnswer,
    previousChartChanged,
    changedDimensions,
    userChangeNote,
    promptGuidance,
  };
}

/**
 * Checks whether a prompt contains an unresolvable ambiguous reference requiring a
 * minimal clarification question. Never asks users to repeat info already in history.
 */
export function detectAmbiguousReferenceNeedingClarification(params: {
  prompt: string;
  history: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>;
}): { needsClarification: boolean; question: string | null } {
  const text = params.prompt.trim();
  const hasPriorContext = params.history.some(
    (m) => m.text.trim().length > 0
  );
  if (hasPriorContext) {
    return { needsClarification: false, question: null };
  }
  if (WHY_RE.test(text)) {
    return {
      needsClarification: true,
      question: 'Which specific chart reading, indicator, or previous observation are you asking about?',
    };
  }
  if (EXPLAIN_THAT_RE.test(text)) {
    return {
      needsClarification: true,
      question: 'Which specific concept, indicator, or chart level would you like me to explain?',
    };
  }
  if (COMPARE_LEVELS_RE.test(text)) {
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
  { re: /\bev_[a-f0-9]{10,}(?:_b\d+)?\b/gi, replacement: '[current chart evidence]' },
  { re: /\bclm_\d+\b/gi, replacement: '' },
  { re: /\bcsf_(?:v_)?\d+\b/gi, replacement: '' },
  { re: /\breq_[a-zA-Z0-9_-]+_iter\d+\b/gi, replacement: '' },
  {
    re: /\b(?:supported_by_snapshot|contradicted_by_snapshot|unsupported_by_snapshot|targeted_partial)\b/gi,
    replacement: 'verified chart status',
  },
  {
    re: /\b(?:marketData|orderFlow|dataQuality|structure)\.[a-zA-Z0-9_.[\]=-]+\b/g,
    replacement: 'the chart evidence',
  },
  {
    re: /\bindicators\[uid=[^\]]+\](?:\.[a-zA-Z0-9_]+)?/g,
    replacement: 'the active indicator',
  },
];

/**
 * Defense-in-depth sanitizer removing accidental internal metadata tokens from
 * user-facing prose while leaving fenced code blocks untouched.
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
    return out.replace(/[ \t]{2,}/g, ' ').replace(/ +\./g, '.');
  });

  const joined = cleanedParts.join('').trim();

  return { text: joined, redactedTokenCount };
}
