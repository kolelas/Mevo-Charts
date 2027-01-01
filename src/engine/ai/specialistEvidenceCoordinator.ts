/**
 * MEVO CHARTS — Batch 4.5C: Deterministic Specialist Evidence Coordination
 *
 * Reconciles outputs from existing deterministic MEVO specialists against a
 * validated `ChartEvidenceSnapshot` and optional Batch 4.5B `ClaimVerificationReport`.
 *
 * Guarantees:
 *  - Zero network calls, zero extra Gemini calls, zero duplicate quant calculations.
 *  - Generic feed metadata, provider labels, and RAG knowledge hits NEVER qualify
 *    as evidence for a factual chart claim.
 *  - Supported findings require either a validated explicit claim-specific
 *    `SpecialistEvidenceReference` or a strict value/event match against the
 *    current validated `ChartEvidenceSnapshot`.
 *  - Only fully completed (`completed` | `validated_deterministic`) and `verified`
 *    packets qualify as completed specialist execution.
 *  - Specialist agreement NEVER proves a market fact or overrides chart evidence.
 *  - Repeating the same underlying evidence through multiple specialists does NOT
 *    count as independent confirmation.
 *  - Conflicting conclusions remain explicitly conflicting.
 *  - Unsupported findings are explicitly surfaced in the prompt brief so the model
 *    qualifies or omits them rather than presenting them as confirmed facts.
 *  - Deterministic aggregation and stable sorting with zero arbitrary confidence scores.
 *  - User-facing prompt formatting strips all internal IDs, paths, and status enums.
 */

import type { ChartEvidenceSnapshot } from './chartEvidenceSnapshot.ts';
import type { ClaimVerificationReport } from './claimEvidenceVerifier.ts';
import type {
  SpecialistCollaborationPacket,
  StructuredEvidenceSynthesis,
} from './skills/types.ts';

export const SPECIALIST_COORDINATOR_SCHEMA_VERSION = '4.5c.2' as const;

export type CoordinatedFindingStatus =
  | 'supported'
  | 'contradicted'
  | 'unsupported'
  | 'conflicting'
  | 'incomplete'
  | 'unavailable';

export type CoordinatedEvidenceCategory =
  | 'identity'
  | 'candle'
  | 'indicator'
  | 'structure'
  | 'htf'
  | 'order_flow'
  | 'data_quality'
  | 'statistics'
  | 'strategy'
  | 'knowledge'
  | 'general';

export interface SpecialistEvidenceReference {
  findingText: string;
  originatingSpecialistId: string;
  evidenceCategory: CoordinatedEvidenceCategory;
  snapshotPath: string;
  observedValue?: string | number | boolean | null;
  snapshotId: string | null;
}

export interface CoordinatedSpecialistFinding {
  findingId: string;
  specialistId: string;
  specialistName: string;
  domain: string;
  statement: string;
  evidencePath: string | null;
  evidenceCategory: CoordinatedEvidenceCategory;
  evidenceBinding?: 'explicit_reference' | 'snapshot_matched' | 'none';
  snapshotId: string | null;
  verificationState: CoordinatedFindingStatus;
  specialistCompleted: boolean;
  isSharedEvidence: boolean;
  sharedEvidenceKey: string | null;
  incomplete: boolean;
  conflicting: boolean;
  unsupported: boolean;
  reason: string;
}

export interface CoordinatedFindingGroup {
  topicKey: string;
  evidencePath: string | null;
  status: CoordinatedFindingStatus;
  /** Number of distinct underlying evidence keys supporting the topic (shared evidence counts as 1). */
  independentSupportCount: number;
  /** Number of additional specialist entries repeating the same underlying evidence key. */
  repeatedEvidenceCount: number;
  specialistIds: string[];
  reason: string;
}

export interface CoordinatedEvidenceSummary {
  totalFindings: number;
  supportedCount: number;
  contradictedCount: number;
  unsupportedCount: number;
  conflictingCount: number;
  incompleteCount: number;
  unavailableCount: number;
  snapshotMismatchCount: number;
  independentAgreementCount: number;
  repeatedEvidenceCount: number;
}

export interface CoordinatedSpecialistEvidenceResult {
  schemaVersion: typeof SPECIALIST_COORDINATOR_SCHEMA_VERSION;
  snapshotId: string | null;
  supportedFindings: CoordinatedSpecialistFinding[];
  contradictedFindings: CoordinatedSpecialistFinding[];
  unsupportedFindings: CoordinatedSpecialistFinding[];
  conflictingFindings: CoordinatedSpecialistFinding[];
  incompleteCoverage: Array<{ specialistId: string; specialistName: string; reason: string }>;
  unavailableEvidence: Array<{ evidenceCategory: CoordinatedEvidenceCategory; reason: string }>;
  snapshotMismatches: Array<{
    specialistId: string;
    specialistName: string;
    findingSnapshotId: string | null;
    expectedSnapshotId: string | null;
  }>;
  groups: CoordinatedFindingGroup[];
  summary: CoordinatedEvidenceSummary;
}

export interface ExpectedSpecialistRef {
  specialistId: string;
  specialistName: string;
}

export interface CoordinateSpecialistEvidenceInput {
  snapshot: ChartEvidenceSnapshot | null;
  synthesis: StructuredEvidenceSynthesis;
  claimReport?: ClaimVerificationReport | null;
  /** Optional typed claim-specific evidence bindings verified against the current snapshot. */
  evidenceReferences?: ReadonlyArray<SpecialistEvidenceReference>;
  /** Optional per-specialist snapshot IDs when packets originated from separate snapshots. */
  specialistSnapshotIds?: Readonly<Record<string, string | null>>;
  /** Optional roster of expected specialists to record missing members as incomplete coverage. */
  expectedSpecialists?: ReadonlyArray<ExpectedSpecialistRef>;
}

const BULLISH_RE = /\b(bullish|uptrend|breakout\s+up|higher\s+highs|positive\s+delta|buying\s+pressure|oversold)\b/i;
const BEARISH_RE = /\b(bearish|downtrend|breakdown|lower\s+lows|negative\s+delta|selling\s+pressure|overbought)\b/i;
const UNSAFE_PATH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const NUMBER_TOKEN_RE = /-?\d[\d,]*(?:\.\d+)?/g;
const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'are',
  'was',
  'were',
  'has',
  'have',
  'had',
  'its',
  'not',
  'but',
  'about',
  'current',
  'chart',
  'shows',
  'show',
  'reading',
  'level',
  'price',
  'active',
  'value',
  'near',
  'around',
]);

const COMPLETED_EXECUTION_STATES = new Set<string>(['completed', 'validated_deterministic']);

function classifyCategory(skillId: string, statement: string): CoordinatedEvidenceCategory {
  if (
    /\b(cvd|delta|footprint|l2|order\s*book|volume\s+profile|poc|vah|val)\b/i.test(statement)
  ) {
    return 'order_flow';
  }
  if (/\b(htf|higher[- ]timeframe)\b/i.test(statement)) {
    return 'htf';
  }
  if (
    /\b(bos|choch|mss|swing|fvg|fair\s+value\s+gap|order\s+block|zone|breakout|structure|regime)\b/i.test(
      statement
    )
  ) {
    return 'structure';
  }
  if (/\b(rsi|ema|sma|macd|vwap|atr|adx|bollinger|supertrend|stoch)\b/i.test(statement)) {
    return 'indicator';
  }
  if (/\b(backtest|sharpe|in[- ]sample|out[- ]of[- ]sample|walk[- ]forward)\b/i.test(statement)) {
    return 'strategy';
  }
  if (
    /\b(p-value|t-test|significant|significance|correlation|variance|volatility|skew|kurtosis)\b/i.test(
      statement
    )
  ) {
    return 'statistics';
  }
  if (
    /\b(synthetic|demo|delayed|eod|end-of-day|stale|freshness|bar\s+age|missing|gap|duplicate\w*|repaint|lookahead|provenance|bar\s+count|bars\s+loaded)\b/i.test(
      statement
    )
  ) {
    return 'data_quality';
  }
  if (/\b(candle|close|closed|open|high|low|ohlc|bar)\b/i.test(statement)) {
    return 'candle';
  }
  if (/\b(knowledge\s+spec|textbook|definition|rag\s+reference)\b/i.test(statement)) {
    return 'knowledge';
  }
  if (/\b(symbol|pair|exchange|market\s+type|timeframe|chart\s+type|provider)\b/i.test(statement)) {
    return 'identity';
  }
  if (skillId.includes('order_flow')) return 'order_flow';
  if (skillId.includes('structure')) return 'structure';
  if (skillId.includes('indicator')) return 'indicator';
  if (skillId.includes('strategy')) return 'strategy';
  if (skillId.includes('quant')) return 'statistics';
  if (skillId.includes('auditor')) return 'data_quality';
  return 'general';
}

function normalizeTopicKey(category: CoordinatedEvidenceCategory, statement: string): string {
  const lower = statement.toLowerCase();
  if (/\b(cvd|taker|delta)\b/.test(lower)) return 'order_flow:cvd';
  if (/\b(l2|order\s*book|depth|resting\s+(?:bid|ask))\b/.test(lower)) return 'order_flow:l2_depth';
  if (/\b(footprint|cluster)\b/.test(lower)) return 'order_flow:footprint';
  if (/\b(volume\s+profile|poc|vah|val)\b/.test(lower)) return 'order_flow:volume_profile';
  if (/\b(htf|higher[- ]timeframe)\b/.test(lower)) return 'htf:confluence';
  if (/\b(bos|choch|mss|breakout|breakdown)\b/.test(lower)) return 'structure:break_event';
  if (/\b(fvg|fair\s+value\s+gap)\b/.test(lower)) return 'structure:fvg';
  if (/\b(order\s+block)\b/.test(lower)) return 'structure:order_block';
  if (/\b(trend|uptrend|downtrend|bullish|bearish|regime)\b/.test(lower)) return 'directional_bias';
  if (/\b(rsi)\b/.test(lower)) return 'indicator:rsi';
  if (/\b(ema|sma|vwap|macd)\b/.test(lower)) return 'indicator:trend_oscillator';
  return `${category}:${lower.replace(/[^a-z0-9]+/g, '_').slice(0, 32)}`;
}

function detectDirectionPolarity(statement: string): 'bullish' | 'bearish' | 'none' {
  const hasBull = BULLISH_RE.test(statement);
  const hasBear = BEARISH_RE.test(statement);
  if (hasBull && !hasBear) return 'bullish';
  if (hasBear && !hasBull) return 'bearish';
  return 'none';
}

/**
 * Strict completion gate: ONLY `completed` or `validated_deterministic` execution
 * paired with `verified` validation status counts as a completed specialist run.
 */
export function isPacketCompleted(pkt: SpecialistCollaborationPacket): boolean {
  if (!pkt.executionState || !COMPLETED_EXECUTION_STATES.has(pkt.executionState)) {
    return false;
  }
  return pkt.validationStatus === 'verified';
}

function isPacketUnavailable(pkt: SpecialistCollaborationPacket): boolean {
  return pkt.executionState === 'unavailable' || pkt.validationStatus === 'unavailable';
}

function isPacketChallenged(pkt: SpecialistCollaborationPacket): boolean {
  return pkt.executionState === 'challenged' || pkt.validationStatus === 'challenged';
}

function isCategoryAvailableInSnapshot(
  category: CoordinatedEvidenceCategory,
  topicKey: string,
  snapshot: ChartEvidenceSnapshot | null
): { available: boolean; reason?: string } {
  if (!snapshot) {
    return { available: false, reason: 'No validated chart snapshot is available.' };
  }
  if (category === 'order_flow') {
    if (topicKey === 'order_flow:l2_depth' && !snapshot.orderFlow.liveDepthAvailable) {
      return { available: false, reason: 'Live order-book depth is unavailable on the active feed.' };
    }
    if (topicKey === 'order_flow:footprint' && !snapshot.orderFlow.footprintAvailable) {
      return { available: false, reason: 'Cluster footprint data is unavailable on the active feed.' };
    }
    if (topicKey === 'order_flow:cvd' && !snapshot.orderFlow.takerVolumeVerified) {
      return { available: false, reason: 'Verified taker-buy volume is unavailable for CVD.' };
    }
    if (topicKey === 'order_flow:volume_profile' && !snapshot.orderFlow.volumeProfile) {
      return { available: false, reason: 'Volume Profile data is unavailable for the loaded bars.' };
    }
  }
  if (category === 'htf' && !snapshot.structure.higherTimeframeConfluence.verified) {
    return { available: false, reason: 'Verified higher-timeframe confluence data is unavailable.' };
  }
  if (category === 'candle' && !snapshot.marketData.latestCompletedBar) {
    return { available: false, reason: 'No completed candle is available in the snapshot.' };
  }
  if (category === 'data_quality' && snapshot.marketData.barCount === 0) {
    return { available: false, reason: 'No market bars are loaded.' };
  }
  return { available: true };
}

function extractNumbers(text: string): number[] {
  const matches = text.match(NUMBER_TOKEN_RE);
  if (!matches) return [];
  const nums: number[] = [];
  for (const m of matches) {
    const parsed = Number(m.replace(/,/g, ''));
    if (Number.isFinite(parsed)) nums.push(parsed);
  }
  return nums;
}

function numericApproxEqual(a: number, b: number, absTol = 0.05, relTol = 0.002): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  const tol = Math.max(absTol, Math.abs(b) * relTol);
  return Math.abs(a - b) <= tol;
}

function valuesMatchStrictly(
  expected: string | number | boolean | null,
  actual: unknown
): boolean {
  if (expected === null) return actual === null;
  if (typeof expected === 'number') {
    return typeof actual === 'number' && numericApproxEqual(expected, actual, 1e-6, 1e-4);
  }
  if (typeof expected === 'boolean') {
    return actual === expected;
  }
  return typeof actual === 'string' && actual.trim().toLowerCase() === expected.trim().toLowerCase();
}

/**
 * Safe read-only lookup inside a validated `ChartEvidenceSnapshot`.
 * Rejects prototype-chain keys and supports `indicators[uid=...].field` selectors.
 */
function resolveSnapshotPathValue(
  snapshot: ChartEvidenceSnapshot,
  rawPath: string
): { found: boolean; value: unknown } {
  const path = rawPath.trim();
  if (!path || path.length > 160) return { found: false, value: undefined };

  const segments: string[] = [];
  for (const part of path.split('.')) {
    if (!part) return { found: false, value: undefined };
    const indMatch = part.match(/^indicators\[uid=([a-zA-Z0-9_-]+)\]$/);
    if (indMatch) {
      segments.push('indicators');
      segments.push(`__uid:${indMatch[1]}`);
      continue;
    }
    const arrMatch = part.match(/^([a-zA-Z][a-zA-Z0-9_]*)\[(\d{1,3})\]$/);
    if (arrMatch) {
      if (UNSAFE_PATH_KEYS.has(arrMatch[1])) return { found: false, value: undefined };
      segments.push(arrMatch[1]);
      segments.push(`__idx:${arrMatch[2]}`);
      continue;
    }
    if (UNSAFE_PATH_KEYS.has(part)) return { found: false, value: undefined };
    segments.push(part);
  }

  let cursor: unknown = snapshot;
  for (const seg of segments) {
    if (cursor === null || cursor === undefined) return { found: false, value: undefined };
    if (seg.startsWith('__uid:')) {
      if (!Array.isArray(cursor)) return { found: false, value: undefined };
      const targetUid = seg.slice(6);
      const hit = cursor.find(
        (entry) =>
          entry &&
          typeof entry === 'object' &&
          'uid' in entry &&
          (entry as { uid?: unknown }).uid === targetUid
      );
      if (!hit) return { found: false, value: undefined };
      cursor = hit;
      continue;
    }
    if (seg.startsWith('__idx:')) {
      if (!Array.isArray(cursor)) return { found: false, value: undefined };
      const idx = Number(seg.slice(6));
      if (!Number.isInteger(idx) || idx < 0 || idx >= cursor.length) {
        return { found: false, value: undefined };
      }
      cursor = cursor[idx];
      continue;
    }
    if (typeof cursor !== 'object' || Array.isArray(cursor)) {
      return { found: false, value: undefined };
    }
    if (!Object.hasOwn(cursor, seg)) return { found: false, value: undefined };
    cursor = (cursor as Record<string, unknown>)[seg];
  }
  return { found: true, value: cursor };
}

const TIMEFRAME_TOKEN_RE = /\b\d+(?:s|m|h|d|w|mo)\b/gi;
const INDICATOR_PERIOD_RE =
  /\b(?:rsi|ema|sma|macd|vwap|atr|adx|bb|bollinger|supertrend|stoch(?:astic)?)\s*(?:\(\s*\d+(?:\s*,\s*\d+)*\s*\)|\s+\d{1,3})\b/gi;

function extractAssertionNumbers(text: string): number[] {
  const scrubbed = text.replace(TIMEFRAME_TOKEN_RE, ' ');
  return extractNumbers(scrubbed);
}

function extractIndicatorAssertionNumbers(text: string): number[] {
  const scrubbed = text.replace(TIMEFRAME_TOKEN_RE, ' ').replace(INDICATOR_PERIOD_RE, ' ');
  return extractNumbers(scrubbed);
}

type CandleFieldKey = 'o' | 'h' | 'l' | 'c';

function detectRequestedCandleSlot(
  statement: string
): { slot: 'latestCompletedBar' | 'priorCompletedBar' | 'incompleteBar'; ambiguous: boolean } {
  const mentionsPrior = /\b(?:previous|prior|preceding)\s+(?:completed\s+)?(?:candle|bar)\b/i.test(
    statement
  );
  const mentionsForming = /\b(?:forming|unclosed|incomplete|live)\s+(?:candle|bar)\b/i.test(
    statement
  );
  const mentionsLatest = /\b(?:latest|last|most\s+recent)\s+(?:completed\s+)?(?:candle|bar)\b/i.test(
    statement
  );
  const count = (mentionsPrior ? 1 : 0) + (mentionsForming ? 1 : 0) + (mentionsLatest ? 1 : 0);
  if (count > 1) {
    return { slot: 'latestCompletedBar', ambiguous: true };
  }
  if (mentionsForming) return { slot: 'incompleteBar', ambiguous: false };
  if (mentionsPrior) return { slot: 'priorCompletedBar', ambiguous: false };
  return { slot: 'latestCompletedBar', ambiguous: false };
}

function detectMentionedCandleFields(statement: string): Set<CandleFieldKey> {
  const fields = new Set<CandleFieldKey>();
  if (/\b(?:open|opened|opening)\b/i.test(statement)) fields.add('o');
  if (/\b(?:high|peaked)\b/i.test(statement)) fields.add('h');
  if (/\b(?:low|bottomed|dipped)\b/i.test(statement)) fields.add('l');
  if (/\b(?:close|closed|closing)\b/i.test(statement)) fields.add('c');
  return fields;
}

const CANDLE_FIELD_BINDING_PATTERNS: ReadonlyArray<{ field: CandleFieldKey; re: RegExp }> = [
  {
    field: 'o',
    re: /\b(?:open|opened|opening(?:\s+price)?)(?:\s+(?:printed|settled|traded))?\s*(?:at|of|was|is|=|:)?\s*\$?(-?\d[\d,]*(?:\.\d+)?)/gi,
  },
  {
    field: 'h',
    re: /\b(?:high|peaked|reached\s+(?:a\s+)?high(?:\s+of)?)(?:\s+(?:printed|was|is|at|of))?\s*(?:at|of|was|is|=|:)?\s*\$?(-?\d[\d,]*(?:\.\d+)?)/gi,
  },
  {
    field: 'l',
    re: /\b(?:low|bottomed|dipped|printed\s+(?:a\s+)?low(?:\s+of)?)(?:\s+(?:printed|was|is|at|of|to))?\s*(?:at|of|was|is|=|:|to)?\s*\$?(-?\d[\d,]*(?:\.\d+)?)/gi,
  },
  {
    field: 'c',
    re: /\b(?:close|closed|closing(?:\s+price)?)(?:\s+(?:printed|settled|finished|traded))?\s*(?:at|of|was|is|=|:)?\s*\$?(-?\d[\d,]*(?:\.\d+)?)/gi,
  },
];

function extractCandleFieldBindings(
  statement: string
): Array<{ field: CandleFieldKey; value: number }> {
  const bindings: Array<{ field: CandleFieldKey; value: number; start: number; end: number }> = [];
  for (const { field, re } of CANDLE_FIELD_BINDING_PATTERNS) {
    re.lastIndex = 0;
    for (;;) {
      const m = re.exec(statement);
      if (!m) break;
      const numStr = m[1];
      const parsed = Number(numStr.replace(/,/g, ''));
      if (!Number.isFinite(parsed)) continue;
      const start = m.index + m[0].lastIndexOf(numStr);
      const end = start + numStr.length;
      if (bindings.some((b) => start < b.end && end > b.start)) continue;
      bindings.push({ field, value: parsed, start, end });
    }
  }
  return bindings.map(({ field, value }) => ({ field, value }));
}

function parseHtfConfluenceDirection(status: string | null): {
  direction: 'bullish' | 'bearish' | 'ambiguous';
  alignment: 'aligned' | 'divergent' | 'unknown';
} {
  if (!status?.trim()) {
    return { direction: 'ambiguous', alignment: 'unknown' };
  }
  const hasAligned = /\baligned\b/i.test(status);
  const hasDivergent = /\bdivergent\b/i.test(status);
  const alignment: 'aligned' | 'divergent' | 'unknown' =
    hasAligned && !hasDivergent
      ? 'aligned'
      : hasDivergent && !hasAligned
        ? 'divergent'
        : 'unknown';

  const explicitHtfMatch = status.match(
    /higher-?tf[=:\s]+(BULLISH_TREND|BEARISH_TREND|CONSOLIDATION|EXPANSION|INSUFFICIENT_DATA)/i
  );
  if (explicitHtfMatch) {
    const regime = explicitHtfMatch[1].toUpperCase();
    if (regime === 'BULLISH_TREND') return { direction: 'bullish', alignment };
    if (regime === 'BEARISH_TREND') return { direction: 'bearish', alignment };
    return { direction: 'ambiguous', alignment };
  }

  return { direction: 'ambiguous', alignment };
}

function checkHtfStatementAgainstConfluence(
  statement: string,
  htf: ChartEvidenceSnapshot['structure']['higherTimeframeConfluence']
): boolean {
  if (!htf.verified || !htf.status?.trim()) return false;
  if (extractAssertionNumbers(statement).length > 0) return false;

  const lower = statement.toLowerCase();
  const mentionedTimeframes = statement.match(TIMEFRAME_TOKEN_RE)?.map((t) => t.toLowerCase()) ?? [];
  if (htf.timeframe) {
    const expectedTf = htf.timeframe.toLowerCase();
    if (mentionedTimeframes.length > 0 && !mentionedTimeframes.every((t) => t === expectedTf)) {
      return false;
    }
    if (mentionedTimeframes.length === 0 && !lower.includes(expectedTf)) {
      return false;
    }
  } else if (mentionedTimeframes.length > 0) {
    return false;
  }

  const wantsBull = /\b(bullish|uptrend)\b/i.test(statement);
  const wantsBear = /\b(bearish|downtrend)\b/i.test(statement);
  const wantsAligned = /\b(aligned|confluence|confluent|agrees|agreeing|confirms|in\s+alignment|matches)\b/i.test(
    statement
  );
  const wantsDivergent = /\b(divergent|diverges|diverging|conflicts|conflicting|opposes|opposing|disagrees)\b/i.test(
    statement
  );
  const wantsAvailability = /\b(verified|available)\b/i.test(statement);

  if (wantsBull && wantsBear) return false;
  if (wantsAligned && wantsDivergent) return false;

  const parsed = parseHtfConfluenceDirection(htf.status);
  let assertedCount = 0;
  if (wantsBull) {
    assertedCount++;
    if (parsed.direction !== 'bullish') return false;
  }
  if (wantsBear) {
    assertedCount++;
    if (parsed.direction !== 'bearish') return false;
  }
  if (wantsAligned) {
    assertedCount++;
    if (parsed.alignment !== 'aligned') return false;
  }
  if (wantsDivergent) {
    assertedCount++;
    if (parsed.alignment !== 'divergent') return false;
  }

  if (assertedCount === 0) {
    return wantsAvailability;
  }
  return true;
}

function isPathCompatibleWithCategory(
  rawPath: string,
  category: CoordinatedEvidenceCategory
): boolean {
  const path = rawPath.trim();
  if (category === 'identity') {
    return /^identity\.(?:symbol|pair|exchange|provider|marketType|timeframe|chartType|seriesType|contractType|compareSymbol)$/.test(
      path
    );
  }
  if (category === 'candle') {
    return /^marketData\.(?:latestCompletedBar|priorCompletedBar|incompleteBar)\.(?:o|h|l|c|v|t)$/.test(
      path
    );
  }
  if (category === 'indicator') {
    return /^indicators\[uid=[a-zA-Z0-9_-]+\]\.(?:value|priorValue|formingBarValue)$/.test(path);
  }
  if (category === 'structure') {
    return (
      path === 'structure.regime' ||
      path === 'structure.structuralLevels.latestEventLevel' ||
      /^structure\.confirmedEvents\[\d{1,3}\]$/.test(path) ||
      /^structure\.fairValueGaps\[\d{1,3}\]$/.test(path) ||
      /^structure\.orderBlocks\[\d{1,3}\]$/.test(path)
    );
  }
  if (category === 'htf') {
    return (
      path === 'structure.higherTimeframeConfluence' ||
      path === 'structure.higherTimeframeConfluence.status' ||
      path === 'structure.higherTimeframeConfluence.timeframe'
    );
  }
  if (category === 'order_flow') {
    return (
      path === 'orderFlow.cvd' ||
      path === 'orderFlow.volumeProfile.poc' ||
      path === 'orderFlow.volumeProfile.vah' ||
      path === 'orderFlow.volumeProfile.val' ||
      path === 'orderFlow.footprintAvailable' ||
      path === 'orderFlow.liveDepthAvailable'
    );
  }
  if (category === 'data_quality') {
    return (
      path === 'dataQuality.duplicateTimestamps' ||
      path === 'marketData.duplicateTimestamps' ||
      path === 'dataQuality.missingBarsDetected' ||
      path === 'marketData.missingBars' ||
      path === 'marketData.gapIntervalCount' ||
      path === 'marketData.barCount' ||
      path === 'marketData.closedBarCount' ||
      path === 'marketData.freshnessBand' ||
      path === 'marketData.freshnessReference' ||
      path === 'dataQuality.isDemoSample' ||
      path === 'marketData.isDemoSynthetic' ||
      path === 'dataQuality.isDelayedOrEod' ||
      path === 'marketData.isDelayedOrEod'
    );
  }
  return false;
}

const AGGREGATE_STRUCTURE_COUNT_RE =
  /\b(?:total|exact|all|no|zero|\d+)\s+(?:active\s+|unmitigated\s+|open\s+|confirmed\s+)?(?:fvgs?|fair\s+value\s+gaps?|order\s+blocks?|obs?)\b/i;

function isWordBoundaryMatch(haystackLower: string, needleRaw: string): boolean {
  const needle = needleRaw.trim().toLowerCase();
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(haystackLower);
}

function isReferencePathSemanticallyCompatible(
  statement: string,
  category: CoordinatedEvidenceCategory,
  rawPath: string,
  snapshot: ChartEvidenceSnapshot,
  resolvedValue: unknown,
  observedValue: SpecialistEvidenceReference['observedValue']
): { ok: boolean; reason?: string } {
  const path = rawPath.trim();
  const lower = statement.toLowerCase();

  if (category === 'candle') {
    const slotInfo = detectRequestedCandleSlot(statement);
    if (slotInfo.ambiguous) {
      return {
        ok: false,
        reason: 'Evidence reference cannot bind an ambiguous multi-candle statement.',
      };
    }
    const barMatch = path.match(
      /^marketData\.(latestCompletedBar|priorCompletedBar|incompleteBar)\.(o|h|l|c|v|t)$/
    );
    if (!barMatch) {
      return { ok: false, reason: 'Evidence reference path does not point to a candle field.' };
    }
    if (barMatch[1] !== slotInfo.slot) {
      return {
        ok: false,
        reason: 'Evidence reference points to a different candle than the claim describes.',
      };
    }
    const mentionedFields = detectMentionedCandleFields(statement);
    const pathField = barMatch[2];
    if (mentionedFields.size === 1) {
      const [expectedField] = Array.from(mentionedFields);
      if (pathField !== expectedField) {
        return {
          ok: false,
          reason: 'Evidence reference points to a different OHLC field than the claim describes.',
        };
      }
    } else if (mentionedFields.size > 1) {
      return {
        ok: false,
        reason: 'A single evidence reference cannot substantiate multiple OHLC fields.',
      };
    } else if (pathField !== 'v' && pathField !== 't') {
      return {
        ok: false,
        reason: 'Candle claim must specify which OHLC field is being asserted.',
      };
    }
    return { ok: true };
  }

  if (category === 'indicator') {
    const m = path.match(/^indicators\[uid=([a-zA-Z0-9_-]+)\]\.(value|priorValue|formingBarValue)$/);
    if (!m) {
      return { ok: false, reason: 'Evidence reference path does not point to an indicator value field.' };
    }
    const [, uid, field] = m;
    const ind = snapshot.indicators.find((i) => i.uid === uid);
    if (ind?.status !== 'valid') {
      return { ok: false, reason: 'Referenced indicator does not exist or is not valid.' };
    }
    const namedIndicators = snapshot.indicators.filter(
      (i) => isWordBoundaryMatch(lower, i.id) || isWordBoundaryMatch(lower, i.name)
    );
    if (namedIndicators.length !== 1 || namedIndicators[0].uid !== uid) {
      return {
        ok: false,
        reason: 'Indicator evidence reference does not uniquely match the indicator named in the claim.',
      };
    }
    const wantsPrior = /\b(?:prior|previous|preceding)\b/i.test(statement);
    const wantsForming = /\b(?:forming|unclosed|incomplete|live)\b/i.test(statement);
    if (wantsPrior && wantsForming) {
      return { ok: false, reason: 'Ambiguous indicator temporal reference.' };
    }
    const expectedField = wantsPrior ? 'priorValue' : wantsForming ? 'formingBarValue' : 'value';
    if (field !== expectedField) {
      return {
        ok: false,
        reason: 'Indicator evidence reference points to the wrong bar field for this claim.',
      };
    }
    return { ok: true };
  }

  if (category === 'structure') {
    const eventMatch = statement.match(/\b(BOS|CHoCH|MSS)\b/i);
    const mentionsRegime = /\b(regime|trend\s+state)\b/i.test(statement);
    const mentionsFvg = /\b(fvg|fair\s+value\s+gap)\b/i.test(statement);
    const mentionsOb = /\border\s+block\b/i.test(statement);
    const claimKinds =
      (eventMatch ? 1 : 0) + (mentionsRegime ? 1 : 0) + (mentionsFvg ? 1 : 0) + (mentionsOb ? 1 : 0);
    if (claimKinds !== 1) {
      return { ok: false, reason: 'Structure claim must refer unambiguously to one structural construct.' };
    }

    if ((mentionsFvg || mentionsOb) && AGGREGATE_STRUCTURE_COUNT_RE.test(statement)) {
      return {
        ok: false,
        reason: 'Aggregate FVG/order-block counts cannot be substantiated from bounded retained entries.',
      };
    }

    if (eventMatch) {
      const isEventPath =
        path === 'structure.structuralLevels.latestEventLevel' ||
        /^structure\.confirmedEvents\[\d{1,3}\]$/.test(path);
      if (!isEventPath || !resolvedValue || typeof resolvedValue !== 'object') {
        return { ok: false, reason: 'Structural event claim must bind to a confirmed event entry.' };
      }
      const ev = resolvedValue as { type?: unknown; direction?: unknown; level?: unknown };
      if (typeof ev.type !== 'string' || ev.type.toUpperCase() !== eventMatch[1].toUpperCase()) {
        return { ok: false, reason: 'Referenced structural event type does not match the claim.' };
      }
      const wantsBull = /\bbullish\b/i.test(statement);
      const wantsBear = /\bbearish\b/i.test(statement);
      if (wantsBull && wantsBear) {
        return { ok: false, reason: 'Contradictory directional structural event claim.' };
      }
      if (wantsBull && ev.direction !== 'BULLISH') {
        return { ok: false, reason: 'Referenced structural event direction is not bullish.' };
      }
      if (wantsBear && ev.direction !== 'BEARISH') {
        return { ok: false, reason: 'Referenced structural event direction is not bearish.' };
      }
      const assertedNums = extractAssertionNumbers(statement);
      if (assertedNums.length === 1) {
        if (typeof ev.level !== 'number' || !numericApproxEqual(assertedNums[0], ev.level, 0.05, 0.001)) {
          return { ok: false, reason: 'Referenced structural event level does not match the claim.' };
        }
        if (typeof observedValue !== 'number' || !numericApproxEqual(observedValue, ev.level, 0.05, 0.001)) {
          return { ok: false, reason: 'Observed value must match the referenced structural event level.' };
        }
      }
      return { ok: true };
    }

    if (mentionsRegime) {
      if (path !== 'structure.regime' || typeof resolvedValue !== 'string') {
        return { ok: false, reason: 'Regime claim must bind strictly to structure.regime.' };
      }
      const wantsBull = /\b(bullish|uptrend)\b/i.test(statement);
      const wantsBear = /\b(bearish|downtrend)\b/i.test(statement);
      const wantsConsol = /\b(consolidation|ranging|sideways)\b/i.test(statement);
      const wantsExp = /\bexpansion\b/i.test(statement);
      if ((wantsBull && wantsBear) || extractAssertionNumbers(statement).length > 0) {
        return { ok: false, reason: 'Ambiguous or numeric regime claim cannot bind to regime enum.' };
      }
      if (wantsBull && resolvedValue !== 'BULLISH_TREND') {
        return { ok: false, reason: 'Structure regime is not bullish.' };
      }
      if (wantsBear && resolvedValue !== 'BEARISH_TREND') {
        return { ok: false, reason: 'Structure regime is not bearish.' };
      }
      if (wantsConsol && resolvedValue !== 'CONSOLIDATION') {
        return { ok: false, reason: 'Structure regime is not consolidation.' };
      }
      if (wantsExp && resolvedValue !== 'EXPANSION') {
        return { ok: false, reason: 'Structure regime is not expansion.' };
      }
      if (!wantsBull && !wantsBear && !wantsConsol && !wantsExp) {
        return { ok: false, reason: 'Regime claim must state a verifiable regime value.' };
      }
      return { ok: true };
    }

    if (mentionsFvg) {
      if (!/^structure\.fairValueGaps\[\d{1,3}\]$/.test(path) || !resolvedValue || typeof resolvedValue !== 'object') {
        return { ok: false, reason: 'FVG claim must bind to an individual retained FVG entry.' };
      }
      const fvg = resolvedValue as { direction?: unknown; kind?: unknown; low?: unknown; high?: unknown };
      const dir = String(fvg.direction ?? fvg.kind ?? '').toUpperCase();
      if (/\bbullish\b/i.test(statement) && !dir.includes('BULL')) {
        return { ok: false, reason: 'Referenced FVG direction is not bullish.' };
      }
      if (/\bbearish\b/i.test(statement) && !dir.includes('BEAR')) {
        return { ok: false, reason: 'Referenced FVG direction is not bearish.' };
      }
      const nums = extractAssertionNumbers(statement);
      if (nums.length === 1 && (typeof fvg.low !== 'number' || typeof fvg.high !== 'number' || nums[0] < fvg.low - 0.05 || nums[0] > fvg.high + 0.05)) {
        return { ok: false, reason: 'Asserted price does not lie within the referenced FVG.' };
      }
      return { ok: true };
    }

    if (mentionsOb) {
      if (!/^structure\.orderBlocks\[\d{1,3}\]$/.test(path) || !resolvedValue || typeof resolvedValue !== 'object') {
        return { ok: false, reason: 'Order-block claim must bind to an individual retained order-block entry.' };
      }
      const ob = resolvedValue as { direction?: unknown; kind?: unknown; low?: unknown; high?: unknown };
      const dir = String(ob.direction ?? ob.kind ?? '').toUpperCase();
      if (/\bbullish\b/i.test(statement) && !dir.includes('BULL')) {
        return { ok: false, reason: 'Referenced order block direction is not bullish.' };
      }
      if (/\bbearish\b/i.test(statement) && !dir.includes('BEAR')) {
        return { ok: false, reason: 'Referenced order block direction is not bearish.' };
      }
      const nums = extractAssertionNumbers(statement);
      if (nums.length === 1 && (typeof ob.low !== 'number' || typeof ob.high !== 'number' || nums[0] < ob.low - 0.05 || nums[0] > ob.high + 0.05)) {
        return { ok: false, reason: 'Asserted price does not lie within the referenced order block.' };
      }
      return { ok: true };
    }

    return { ok: false, reason: 'Unsupported structure reference semantics.' };
  }

  if (category === 'htf') {
    if (path === 'structure.higherTimeframeConfluence.timeframe') {
      const wantsDirectionalOrAlign =
        /\b(bullish|bearish|uptrend|downtrend|aligned|confluence|confluent|divergent|diverges|conflicts|opposes|agrees|confirms)\b/i.test(
          statement
        );
      if (wantsDirectionalOrAlign) {
        return {
          ok: false,
          reason: 'Higher-timeframe timeframe field cannot substantiate directional or alignment claims.',
        };
      }
      if (!snapshot.structure.higherTimeframeConfluence.verified) {
        return { ok: false, reason: 'Higher-timeframe data is not verified.' };
      }
      return { ok: true };
    }
    if (!checkHtfStatementAgainstConfluence(statement, snapshot.structure.higherTimeframeConfluence)) {
      return {
        ok: false,
        reason: 'Verified higher-timeframe confluence does not satisfy all claimed HTF conditions.',
      };
    }
    return { ok: true };
  }

  if (category === 'order_flow') {
    const hasCvd = /\b(cvd|delta)\b/i.test(statement);
    const hasPoc = /\bpoc\b/i.test(statement);
    const hasVah = /\bvah\b/i.test(statement);
    const hasVal = /\bval\b/i.test(statement);
    const hasFootprint = /\bfootprint\b/i.test(statement);
    const hasDepth = /\b(l2|depth|order\s*book)\b/i.test(statement);
    const count =
      (hasCvd ? 1 : 0) +
      (hasPoc ? 1 : 0) +
      (hasVah ? 1 : 0) +
      (hasVal ? 1 : 0) +
      (hasFootprint ? 1 : 0) +
      (hasDepth ? 1 : 0);
    if (count !== 1) {
      return { ok: false, reason: 'Order-flow claim must bind to exactly one specific metric.' };
    }
    if (hasCvd) {
      if (path !== 'orderFlow.cvd' || !snapshot.orderFlow.cvdAvailable || !snapshot.orderFlow.takerVolumeVerified) {
        return { ok: false, reason: 'CVD/delta claim must bind to verified orderFlow.cvd.' };
      }
      return { ok: true };
    }
    if (hasPoc) {
      return path === 'orderFlow.volumeProfile.poc'
        ? { ok: true }
        : { ok: false, reason: 'POC claim must bind to orderFlow.volumeProfile.poc.' };
    }
    if (hasVah) {
      return path === 'orderFlow.volumeProfile.vah'
        ? { ok: true }
        : { ok: false, reason: 'VAH claim must bind to orderFlow.volumeProfile.vah.' };
    }
    if (hasVal) {
      return path === 'orderFlow.volumeProfile.val'
        ? { ok: true }
        : { ok: false, reason: 'VAL claim must bind to orderFlow.volumeProfile.val.' };
    }
    if (hasFootprint) {
      return path === 'orderFlow.footprintAvailable' && resolvedValue === true
        ? { ok: true }
        : { ok: false, reason: 'Footprint claim must bind to available footprint evidence.' };
    }
    if (hasDepth) {
      return path === 'orderFlow.liveDepthAvailable' && resolvedValue === true
        ? { ok: true }
        : { ok: false, reason: 'Depth/L2 claim must bind to available live depth evidence.' };
    }
    return { ok: false, reason: 'Unsupported order-flow reference semantics.' };
  }

  if (category === 'data_quality') {
    const hasDup = /\bduplicate\w*\b/i.test(statement);
    const hasMissing = /\bmissing\s+bars?\b/i.test(statement);
    const hasGap = /\bgaps?\b/i.test(statement);
    const hasBarCount = /\b(?:\d+\s+bars?|bar\s+count|bars?\s+loaded)\b/i.test(statement);
    const hasFreshness = /\b(freshness|bar\s+age|stale)\b/i.test(statement);
    const hasDemo = /\b(demo|synthetic|sample)\b/i.test(statement);
    const hasDelayed = /\b(delayed|eod|end-of-day)\b/i.test(statement);
    const count =
      (hasDup ? 1 : 0) +
      (hasMissing ? 1 : 0) +
      (hasGap ? 1 : 0) +
      (hasBarCount ? 1 : 0) +
      (hasFreshness ? 1 : 0) +
      (hasDemo ? 1 : 0) +
      (hasDelayed ? 1 : 0);
    if (count !== 1) {
      return { ok: false, reason: 'Data-quality claim must bind to exactly one specific metric.' };
    }
    if (hasDup) {
      return path === 'dataQuality.duplicateTimestamps' || path === 'marketData.duplicateTimestamps'
        ? { ok: true }
        : { ok: false, reason: 'Duplicate-timestamp claim must bind to duplicateTimestamps.' };
    }
    if (hasMissing) {
      return path === 'dataQuality.missingBarsDetected' || path === 'marketData.missingBars'
        ? { ok: true }
        : { ok: false, reason: 'Missing-bar claim must bind to missingBars evidence.' };
    }
    if (hasGap) {
      return path === 'marketData.gapIntervalCount'
        ? { ok: true }
        : { ok: false, reason: 'Gap-count claim must bind to marketData.gapIntervalCount.' };
    }
    if (hasBarCount) {
      const wantsClosed = /\b(?:closed|completed)\b/i.test(statement);
      const ok = wantsClosed
        ? path === 'marketData.closedBarCount'
        : path === 'marketData.barCount';
      return ok
        ? { ok: true }
        : { ok: false, reason: 'Bar-count claim must bind to the matching barCount field.' };
    }
    if (hasFreshness) {
      return path === 'marketData.freshnessBand' || path === 'marketData.freshnessReference'
        ? { ok: true }
        : { ok: false, reason: 'Freshness claim must bind to freshness fields.' };
    }
    if (hasDemo) {
      return (path === 'dataQuality.isDemoSample' || path === 'marketData.isDemoSynthetic') &&
        resolvedValue === true
        ? { ok: true }
        : { ok: false, reason: 'Demo/synthetic claim must bind to true demo/synthetic flag.' };
    }
    if (hasDelayed) {
      return (path === 'dataQuality.isDelayedOrEod' || path === 'marketData.isDelayedOrEod') &&
        resolvedValue === true
        ? { ok: true }
        : { ok: false, reason: 'Delayed/EOD claim must bind to true delayed/EOD flag.' };
    }
    return { ok: false, reason: 'Unsupported data-quality reference semantics.' };
  }

  if (category === 'identity') {
    const hasSymbol = /\bsymbol\b/i.test(statement);
    const hasPair = /\bpair\b/i.test(statement);
    const hasExchange = /\bexchange\b/i.test(statement);
    const hasProvider = /\bprovider\b/i.test(statement);
    const hasMarketType = /\bmarket\s+type\b/i.test(statement);
    const hasTimeframe = /\btimeframe\b/i.test(statement);
    const hasChartType = /\bchart\s+type\b/i.test(statement);
    const count =
      (hasSymbol ? 1 : 0) +
      (hasPair ? 1 : 0) +
      (hasExchange ? 1 : 0) +
      (hasProvider ? 1 : 0) +
      (hasMarketType ? 1 : 0) +
      (hasTimeframe ? 1 : 0) +
      (hasChartType ? 1 : 0);
    if (count !== 1) {
      return { ok: false, reason: 'Identity claim must bind to exactly one specific identity field.' };
    }
    const expectedPath = hasSymbol
      ? 'identity.symbol'
      : hasPair
        ? 'identity.pair'
        : hasExchange
          ? 'identity.exchange'
          : hasProvider
            ? 'identity.provider'
            : hasMarketType
              ? 'identity.marketType'
              : hasTimeframe
                ? 'identity.timeframe'
                : 'identity.chartType';
    if (path !== expectedPath) {
      return {
        ok: false,
        reason: `Identity claim must bind to ${expectedPath}, not ${path}.`,
      };
    }
    if (typeof resolvedValue !== 'string' || !resolvedValue.trim()) {
      return { ok: false, reason: 'Referenced identity field is empty or unavailable.' };
    }
    if (!isWordBoundaryMatch(lower, resolvedValue)) {
      return { ok: false, reason: 'Claim text does not match the referenced identity value.' };
    }
    return { ok: true };
  }

  // Universal fail-closed rule: never allow an unimplemented category to succeed
  return {
    ok: false,
    reason: 'No explicit reference semantic validator supports this category.',
  };
}

function validateExplicitEvidenceReference(params: {
  statement: string;
  findingCategory: CoordinatedEvidenceCategory;
  pkt: SpecialistCollaborationPacket;
  expectedSnapshotId: string | null;
  snapshot: ChartEvidenceSnapshot | null;
  references: ReadonlyArray<SpecialistEvidenceReference> | undefined;
}): { matched: boolean; evidencePath: string | null; reason?: string } {
  if (!params.snapshot || !params.expectedSnapshotId || !params.references?.length) {
    return { matched: false, evidencePath: null };
  }
  const normalizedStmt = params.statement.trim().toLowerCase();
  const packetOwnerIds = new Set<string>();
  if (params.pkt.originatingSpecialistId) packetOwnerIds.add(params.pkt.originatingSpecialistId);
  if (params.pkt.specialistId) packetOwnerIds.add(params.pkt.specialistId);
  if (params.pkt.skillId) packetOwnerIds.add(params.pkt.skillId);

  const assertedNums =
    params.findingCategory === 'indicator'
      ? extractIndicatorAssertionNumbers(params.statement)
      : extractAssertionNumbers(params.statement);

  for (const ref of params.references) {
    if (ref.findingText.trim().toLowerCase() !== normalizedStmt) continue;
    if (!packetOwnerIds.has(ref.originatingSpecialistId)) continue;
    if (!ref.snapshotId || ref.snapshotId !== params.expectedSnapshotId) {
      return {
        matched: false,
        evidencePath: null,
        reason: 'Evidence reference snapshot does not match the active chart snapshot.',
      };
    }
    if (ref.evidenceCategory !== params.findingCategory) {
      return {
        matched: false,
        evidencePath: null,
        reason: 'Evidence reference category does not match the finding category.',
      };
    }
    if (!isPathCompatibleWithCategory(ref.snapshotPath, params.findingCategory)) {
      return {
        matched: false,
        evidencePath: null,
        reason: 'Evidence reference path is incompatible with the finding category.',
      };
    }
    const resolved = resolveSnapshotPathValue(params.snapshot, ref.snapshotPath);
    if (!resolved.found || resolved.value === undefined) {
      return {
        matched: false,
        evidencePath: null,
        reason: 'Evidence reference path does not resolve in the active chart snapshot.',
      };
    }
    if (resolved.value === null && ref.observedValue === undefined) {
      return {
        matched: false,
        evidencePath: null,
        reason: 'Evidence reference resolves to an unavailable value.',
      };
    }
    const isObjectEntry = typeof resolved.value === 'object' && resolved.value !== null;
    if (!isObjectEntry && ref.observedValue !== undefined && !valuesMatchStrictly(ref.observedValue, resolved.value)) {
      return {
        matched: false,
        evidencePath: null,
        reason: 'Evidence reference value does not match the active chart snapshot.',
      };
    }

    // Numeric claims require an explicit matching observedValue and cannot rely on partial single-number binding
    if (assertedNums.length > 0) {
      if (assertedNums.length > 1) {
        return {
          matched: false,
          evidencePath: null,
          reason: 'A single evidence reference cannot substantiate multiple numeric assertions.',
        };
      }
      if (typeof ref.observedValue !== 'number' || !Number.isFinite(ref.observedValue)) {
        return {
          matched: false,
          evidencePath: null,
          reason: 'Numeric assertion requires an explicit matching observedValue in the evidence reference.',
        };
      }
      if (!numericApproxEqual(assertedNums[0], ref.observedValue, 0.05, 0.001)) {
        return {
          matched: false,
          evidencePath: null,
          reason: 'Evidence reference observedValue does not match the numeric claim asserted.',
        };
      }
    }

    const semantic = isReferencePathSemanticallyCompatible(
      params.statement,
      params.findingCategory,
      ref.snapshotPath,
      params.snapshot,
      resolved.value,
      ref.observedValue
    );
    if (!semantic.ok) {
      return {
        matched: false,
        evidencePath: null,
        reason: semantic.reason ?? 'Evidence reference does not match the claim semantics.',
      };
    }

    return { matched: true, evidencePath: ref.snapshotPath };
  }
  return { matched: false, evidencePath: null };
}

/**
 * Strictly matches a specialist finding string against concrete, semantically exact
 * values inside `ChartEvidenceSnapshot`. Never treats generic feed metadata, RAG
 * references, wrong OHLC fields, unverified HTF directions, or partial multi-number
 * matches as proof.
 */
function matchStatementAgainstSnapshot(
  category: CoordinatedEvidenceCategory,
  statement: string,
  snapshot: ChartEvidenceSnapshot
): { matched: boolean; evidencePath: string | null } {
  const lower = statement.toLowerCase();

  if (
    category === 'statistics' ||
    category === 'strategy' ||
    category === 'knowledge' ||
    category === 'general'
  ) {
    return { matched: false, evidencePath: null };
  }

  if (category === 'identity') {
    if (extractAssertionNumbers(statement).length > 0) {
      return { matched: false, evidencePath: null };
    }
    const sym = snapshot.identity.symbol.toLowerCase();
    const tf = snapshot.identity.timeframe.toLowerCase();
    if (lower.includes(sym) || new RegExp(`\\b${tf}\\b`).test(lower)) {
      return { matched: true, evidencePath: 'identity' };
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'candle') {
    const slotInfo = detectRequestedCandleSlot(statement);
    if (slotInfo.ambiguous) return { matched: false, evidencePath: null };
    const targetBar =
      slotInfo.slot === 'incompleteBar'
        ? snapshot.marketData.incompleteBar
        : slotInfo.slot === 'priorCompletedBar'
          ? snapshot.marketData.priorCompletedBar
          : snapshot.marketData.latestCompletedBar;
    const basePath = `marketData.${slotInfo.slot}`;
    if (!targetBar) return { matched: false, evidencePath: null };

    const allNums = extractAssertionNumbers(statement);
    const bindings = extractCandleFieldBindings(statement);
    if (allNums.length === 0 || bindings.length === 0) {
      return { matched: false, evidencePath: null };
    }
    // Every numeric assertion in the statement must be bound to an explicit OHLC field
    if (bindings.length !== allNums.length) {
      return { matched: false, evidencePath: null };
    }

    for (const binding of bindings) {
      const actual = targetBar[binding.field];
      if (!numericApproxEqual(binding.value, actual, 0.05, 0.001)) {
        return { matched: false, evidencePath: null };
      }
    }

    return {
      matched: true,
      evidencePath: bindings.length === 1 ? `${basePath}.${bindings[0].field}` : basePath,
    };
  }

  if (category === 'indicator') {
    const nums = extractIndicatorAssertionNumbers(statement);
    if (nums.length !== 1) return { matched: false, evidencePath: null };
    const isForming = /\b(forming|unclosed|incomplete)\b/i.test(statement);
    const matchedIndicators = snapshot.indicators.filter(
      (ind) =>
        ind.status === 'valid' &&
        (lower.includes(ind.id.toLowerCase()) || lower.includes(ind.name.toLowerCase()))
    );
    if (matchedIndicators.length !== 1) return { matched: false, evidencePath: null };
    const ind = matchedIndicators[0];
    const targetVal = isForming ? ind.formingBarValue : ind.value;
    if (targetVal === null || !Number.isFinite(targetVal)) return { matched: false, evidencePath: null };
    if (numericApproxEqual(nums[0], targetVal, 0.1, 0.005)) {
      return {
        matched: true,
        evidencePath: `indicators[uid=${ind.uid}].${isForming ? 'formingBarValue' : 'value'}`,
      };
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'structure') {
    const nums = extractAssertionNumbers(statement);
    // Match explicit structural event assertions against confirmedEvents
    const eventMatch = statement.match(/\b(BOS|CHoCH|MSS)\b/i);
    if (eventMatch) {
      const targetType = eventMatch[1].toUpperCase();
      const wantsBull = /\bbullish\b/i.test(statement);
      const wantsBear = /\bbearish\b/i.test(statement);
      if (wantsBull && wantsBear) return { matched: false, evidencePath: null };
      if (nums.length > 1) return { matched: false, evidencePath: null };
      const matchedEvent = snapshot.structure.confirmedEvents.find((ev) => {
        if (ev.type.toUpperCase() !== targetType) return false;
        if (wantsBull && ev.direction !== 'BULLISH') return false;
        if (wantsBear && ev.direction !== 'BEARISH') return false;
        if (nums.length === 1 && !numericApproxEqual(nums[0], ev.level, 0.05, 0.001)) {
          return false;
        }
        return true;
      });
      if (matchedEvent) {
        return { matched: true, evidencePath: 'structure.confirmedEvents' };
      }
      return { matched: false, evidencePath: null };
    }
    // Match explicit regime assertion against snapshot.structure.regime (no unbound numbers)
    if (nums.length > 0) return { matched: false, evidencePath: null };
    const regime = snapshot.structure.regime;
    if (
      regime === 'BULLISH_TREND' &&
      /\b(bullish|uptrend)\b/i.test(statement) &&
      /\b(regime|structure)\b/i.test(statement) &&
      !/\b(bearish|downtrend)\b/i.test(statement)
    ) {
      return { matched: true, evidencePath: 'structure.regime' };
    }
    if (
      regime === 'BEARISH_TREND' &&
      /\b(bearish|downtrend)\b/i.test(statement) &&
      /\b(regime|structure)\b/i.test(statement) &&
      !/\b(bullish|uptrend)\b/i.test(statement)
    ) {
      return { matched: true, evidencePath: 'structure.regime' };
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'htf') {
    if (checkHtfStatementAgainstConfluence(statement, snapshot.structure.higherTimeframeConfluence)) {
      return { matched: true, evidencePath: 'structure.higherTimeframeConfluence' };
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'order_flow') {
    const of = snapshot.orderFlow;
    const nums = extractAssertionNumbers(statement);
    if (nums.length !== 1) return { matched: false, evidencePath: null };
    const hasCvd = /\bcvd\b/i.test(statement);
    const hasPoc = /\bpoc\b/i.test(statement);
    const hasVah = /\bvah\b/i.test(statement);
    const hasVal = /\bval\b/i.test(statement);
    const metricCount = (hasCvd ? 1 : 0) + (hasPoc ? 1 : 0) + (hasVah ? 1 : 0) + (hasVal ? 1 : 0);
    if (metricCount !== 1) return { matched: false, evidencePath: null };

    if (hasCvd && of.cvdAvailable && of.takerVolumeVerified && of.cvd !== null) {
      if (numericApproxEqual(nums[0], of.cvd, 0.5, 0.005)) {
        return { matched: true, evidencePath: 'orderFlow.cvd' };
      }
    }
    if (of.volumeProfileAvailable && of.volumeProfile) {
      const vp = of.volumeProfile;
      if (hasPoc && numericApproxEqual(nums[0], vp.poc, 0.1, 0.002)) {
        return { matched: true, evidencePath: 'orderFlow.volumeProfile.poc' };
      }
      if (hasVah && numericApproxEqual(nums[0], vp.vah, 0.1, 0.002)) {
        return { matched: true, evidencePath: 'orderFlow.volumeProfile.vah' };
      }
      if (hasVal && numericApproxEqual(nums[0], vp.val, 0.1, 0.002)) {
        return { matched: true, evidencePath: 'orderFlow.volumeProfile.val' };
      }
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'data_quality') {
    const nums = extractAssertionNumbers(statement);
    if (
      nums.length === 0 &&
      snapshot.dataQuality.isDemoSample &&
      /\b(demo|synthetic|sample)\b/i.test(statement)
    ) {
      return { matched: true, evidencePath: 'dataQuality.isDemoSample' };
    }
    if (
      nums.length === 0 &&
      snapshot.dataQuality.isDelayedOrEod &&
      /\b(delayed|eod|end-of-day)\b/i.test(statement)
    ) {
      return { matched: true, evidencePath: 'dataQuality.isDelayedOrEod' };
    }
    if (
      nums.length === 1 &&
      /\b\d+\s+bars?\b/i.test(statement) &&
      nums[0] === snapshot.marketData.barCount
    ) {
      return { matched: true, evidencePath: 'marketData.barCount' };
    }
    return { matched: false, evidencePath: null };
  }

  return { matched: false, evidencePath: null };
}

function compareFindingDeterministically(
  a: CoordinatedSpecialistFinding,
  b: CoordinatedSpecialistFinding
): number {
  return (
    a.domain.localeCompare(b.domain) ||
    a.specialistId.localeCompare(b.specialistId) ||
    (a.evidencePath ?? '').localeCompare(b.evidencePath ?? '') ||
    a.statement.localeCompare(b.statement)
  );
}

function significantTokens(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const out = new Set<string>();
  for (const w of words) {
    if (!STOP_WORDS.has(w)) out.add(w);
  }
  return out;
}

function buildGroupsAndSummary(
  findings: CoordinatedSpecialistFinding[],
  incompleteCoverage: CoordinatedSpecialistEvidenceResult['incompleteCoverage'],
  unavailableEvidence: CoordinatedSpecialistEvidenceResult['unavailableEvidence'],
  snapshotMismatches: CoordinatedSpecialistEvidenceResult['snapshotMismatches']
): {
  supportedFindings: CoordinatedSpecialistFinding[];
  contradictedFindings: CoordinatedSpecialistFinding[];
  unsupportedFindings: CoordinatedSpecialistFinding[];
  conflictingFindings: CoordinatedSpecialistFinding[];
  groups: CoordinatedFindingGroup[];
  summary: CoordinatedEvidenceSummary;
} {
  const sorted = [...findings].sort(compareFindingDeterministically);

  // Detect directional conflicts on the same topic across distinct specialists (never hide disagreement).
  const topicBuckets = new Map<string, CoordinatedSpecialistFinding[]>();
  for (const f of sorted) {
    const key = normalizeTopicKey(f.evidenceCategory, f.statement);
    const list = topicBuckets.get(key) ?? [];
    list.push(f);
    topicBuckets.set(key, list);
  }

  for (const [, bucket] of topicBuckets) {
    const hasBull = bucket.some(
      (f) => f.verificationState !== 'contradicted' && detectDirectionPolarity(f.statement) === 'bullish'
    );
    const hasBear = bucket.some(
      (f) => f.verificationState !== 'contradicted' && detectDirectionPolarity(f.statement) === 'bearish'
    );
    if (hasBull && hasBear) {
      for (const f of bucket) {
        if (f.verificationState === 'contradicted') continue;
        f.conflicting = true;
        f.verificationState = 'conflicting';
        f.reason = 'Specialists produced opposing directional findings on the same topic.';
      }
    }
  }

  const groups: CoordinatedFindingGroup[] = [];
  let independentAgreementCount = 0;
  let totalRepeatedEvidence = 0;

  const sortedTopicKeys = Array.from(topicBuckets.keys()).sort();
  for (const topicKey of sortedTopicKeys) {
    const bucket = topicBuckets.get(topicKey) ?? [];
    const supportEvidenceKeys = new Set<string>();
    const allEvidenceKeys = new Set<string>();
    let repeatedForTopic = 0;

    for (const f of bucket) {
      const evKey = f.sharedEvidenceKey ?? `${f.snapshotId ?? 'none'}::${f.evidencePath ?? f.evidenceCategory}`;
      if (allEvidenceKeys.has(evKey) || f.isSharedEvidence) {
        repeatedForTopic++;
      } else {
        allEvidenceKeys.add(evKey);
      }
      if (f.verificationState === 'supported') {
        supportEvidenceKeys.add(evKey);
      }
    }
    totalRepeatedEvidence += repeatedForTopic;

    const hasContradicted = bucket.some((f) => f.verificationState === 'contradicted');
    const hasConflicting = bucket.some((f) => f.verificationState === 'conflicting');
    const hasUnsupported = bucket.some((f) => f.verificationState === 'unsupported');
    const hasUnavailable = bucket.some((f) => f.verificationState === 'unavailable');
    const hasIncomplete = bucket.some((f) => f.verificationState === 'incomplete');
    const hasSupported = supportEvidenceKeys.size > 0;

    // Strict precedence: contradiction > conflict > unsupported > unavailable > incomplete > supported.
    let groupStatus: CoordinatedFindingStatus;
    let groupReason: string;
    if (hasContradicted) {
      groupStatus = 'contradicted';
      groupReason = 'Contradicted by verified chart evidence; specialist agreement cannot override it.';
    } else if (hasConflicting) {
      groupStatus = 'conflicting';
      groupReason = 'Conflicting findings reported across specialists.';
    } else if (hasSupported && !hasUnsupported && !hasUnavailable && !hasIncomplete) {
      groupStatus = 'supported';
      groupReason =
        supportEvidenceKeys.size >= 2
          ? `Compatible findings supported by ${supportEvidenceKeys.size} distinct evidence sources.`
          : repeatedForTopic > 0
            ? 'Supported by one underlying evidence source (repeated across multiple specialists; not independent confirmation).'
            : 'Supported by validated chart evidence.';
      if (supportEvidenceKeys.size >= 2) {
        independentAgreementCount++;
      }
    } else if (hasUnsupported) {
      groupStatus = 'unsupported';
      groupReason = 'Repeated or asserted without sufficient supporting chart evidence.';
    } else if (hasUnavailable) {
      groupStatus = 'unavailable';
      groupReason = 'Required chart evidence is unavailable on the active feed.';
    } else {
      groupStatus = 'incomplete';
      groupReason = 'Incomplete specialist or snapshot coverage prevents full verification.';
    }

    groups.push({
      topicKey,
      evidencePath: bucket[0]?.evidencePath ?? null,
      status: groupStatus,
      independentSupportCount: supportEvidenceKeys.size,
      repeatedEvidenceCount: repeatedForTopic,
      specialistIds: Array.from(new Set(bucket.map((f) => f.specialistId))).sort(),
      reason: groupReason,
    });
  }

  const supportedFindings = sorted.filter((f) => f.verificationState === 'supported');
  const contradictedFindings = sorted.filter((f) => f.verificationState === 'contradicted');
  const unsupportedFindings = sorted.filter((f) => f.verificationState === 'unsupported');
  const conflictingFindings = sorted.filter((f) => f.verificationState === 'conflicting');
  const incompleteFindingsCount = sorted.filter((f) => f.verificationState === 'incomplete').length;
  const unavailableFindingsCount = sorted.filter((f) => f.verificationState === 'unavailable').length;

  return {
    supportedFindings,
    contradictedFindings,
    unsupportedFindings,
    conflictingFindings,
    groups,
    summary: {
      totalFindings: sorted.length,
      supportedCount: supportedFindings.length,
      contradictedCount: contradictedFindings.length,
      unsupportedCount: unsupportedFindings.length,
      conflictingCount: conflictingFindings.length,
      incompleteCount: incompleteFindingsCount + incompleteCoverage.length,
      unavailableCount: unavailableFindingsCount + unavailableEvidence.length,
      snapshotMismatchCount: snapshotMismatches.length,
      independentAgreementCount,
      repeatedEvidenceCount: totalRepeatedEvidence,
    },
  };
}

/**
 * Coordinates existing deterministic specialist packets against a validated
 * `ChartEvidenceSnapshot` and optional Batch 4.5B `ClaimVerificationReport`.
 * Never mutates inputs and never runs additional AI calls.
 */
export function coordinateSpecialistEvidence(
  input: CoordinateSpecialistEvidenceInput
): CoordinatedSpecialistEvidenceResult {
  const expectedSnapshotId = input.snapshot?.snapshotId ?? null;
  const findings: CoordinatedSpecialistFinding[] = [];
  const incompleteCoverage: CoordinatedSpecialistEvidenceResult['incompleteCoverage'] = [];
  const unavailableEvidence: CoordinatedSpecialistEvidenceResult['unavailableEvidence'] = [];
  const snapshotMismatches: CoordinatedSpecialistEvidenceResult['snapshotMismatches'] = [];
  const seenSpecialists = new Set<string>();
  const seenUnavailable = new Set<string>();

  const pushUnavailable = (cat: CoordinatedEvidenceCategory, reason: string) => {
    const key = `${cat}::${reason}`;
    if (seenUnavailable.has(key)) return;
    seenUnavailable.add(key);
    unavailableEvidence.push({ evidenceCategory: cat, reason });
  };

  let seq = 0;
  const nextFindingId = () => `csf_${++seq}`;

  for (const pkt of input.synthesis.specialistPackets) {
    const specialistId = pkt.skillId;
    const specialistName = pkt.skillName;
    seenSpecialists.add(specialistId);
    if (pkt.specialistId) seenSpecialists.add(pkt.specialistId);

    const unavailable = isPacketUnavailable(pkt);
    const challenged = isPacketChallenged(pkt);
    const completed = isPacketCompleted(pkt);
    const hasExplicitSnapshot = Boolean(
      input.specialistSnapshotIds && Object.hasOwn(input.specialistSnapshotIds, specialistId)
    );
    const findingSnapshotId = hasExplicitSnapshot
      ? (input.specialistSnapshotIds?.[specialistId] ?? null)
      : expectedSnapshotId;

    const snapshotMismatch =
      expectedSnapshotId !== null &&
      findingSnapshotId !== null &&
      findingSnapshotId !== expectedSnapshotId;

    if (snapshotMismatch) {
      snapshotMismatches.push({
        specialistId,
        specialistName,
        findingSnapshotId,
        expectedSnapshotId,
      });
    }

    if (unavailable) {
      pushUnavailable(
        classifyCategory(specialistId, pkt.missingInformation[0] ?? specialistName),
        pkt.missingInformation[0] || `${specialistName} data is unavailable on the active feed.`
      );
    } else if (!completed) {
      incompleteCoverage.push({
        specialistId,
        specialistName,
        reason:
          pkt.missingInformation[0] ||
          (challenged
            ? pkt.limitations[0] || 'Specialist findings were challenged by validation checks.'
            : `Specialist did not complete clean verified execution (${pkt.executionState ?? pkt.validationStatus}).`),
      });
    }

    for (const miss of pkt.missingInformation) {
      const cat = classifyCategory(specialistId, miss);
      pushUnavailable(cat, miss);
    }

    const statementList = pkt.findings.length > 0 ? pkt.findings : [];
    if (statementList.length === 0) {
      if (!unavailable && completed) {
        incompleteCoverage.push({
          specialistId,
          specialistName,
          reason: 'Specialist returned no findings.',
        });
      }
      continue;
    }

    for (const rawStatement of statementList) {
      const statement = rawStatement.trim();
      if (!statement) continue;

      const category = classifyCategory(specialistId, statement);
      const topicKey = normalizeTopicKey(category, statement);

      let state: CoordinatedFindingStatus;
      let reason: string;
      let evidencePath: string | null = null;
      let evidenceBinding: CoordinatedSpecialistFinding['evidenceBinding'] = 'none';
      let incomplete = false;
      const conflicting = false;
      let unsupported = false;

      if (snapshotMismatch) {
        state = 'incomplete';
        incomplete = true;
        unsupported = true;
        reason = 'Specialist finding originated from a different chart snapshot than the active evidence.';
      } else if (!input.snapshot) {
        state = 'unavailable';
        unsupported = true;
        reason = 'No validated chart evidence snapshot was available to ground this finding.';
      } else if (unavailable) {
        state = 'unavailable';
        unsupported = true;
        reason = pkt.missingInformation[0] || 'Required specialist data is unavailable on the active feed.';
      } else if (challenged) {
        state = 'unsupported';
        unsupported = true;
        reason = pkt.limitations[0] || 'Flagged by validation auditor as requiring caution.';
      } else if (!completed) {
        const avail = isCategoryAvailableInSnapshot(category, topicKey, input.snapshot);
        state = avail.available ? 'incomplete' : 'unavailable';
        incomplete = true;
        unsupported = true;
        reason =
          avail.reason ??
          `Specialist execution incomplete (${pkt.executionState ?? pkt.validationStatus}).`;
      } else {
        const avail = isCategoryAvailableInSnapshot(category, topicKey, input.snapshot);
        if (!avail.available) {
          state = 'unavailable';
          unsupported = true;
          reason = avail.reason ?? 'Required chart evidence is unavailable.';
          pushUnavailable(category, reason);
        } else {
          // Strict claim-specific evidence check (NEVER trust generic sourceEvidence strings or RAG hits!)
          const explicitRef = validateExplicitEvidenceReference({
            statement,
            findingCategory: category,
            pkt,
            expectedSnapshotId,
            snapshot: input.snapshot,
            references: input.evidenceReferences,
          });
          if (explicitRef.matched && explicitRef.evidencePath) {
            state = 'supported';
            evidencePath = explicitRef.evidencePath;
            evidenceBinding = 'explicit_reference';
            reason = pkt.isSharedEvidence
              ? 'Bound to shared validated chart evidence (not an independent confirmation).'
              : 'Bound to validated claim-specific chart evidence reference.';
          } else if (explicitRef.reason) {
            // Fail closed: a supplied explicit reference that failed validation must NOT fall back to text matching.
            state = 'unsupported';
            unsupported = true;
            reason = explicitRef.reason;
          } else {
            const snapMatch = matchStatementAgainstSnapshot(category, statement, input.snapshot);
            if (snapMatch.matched && snapMatch.evidencePath) {
              state = 'supported';
              evidencePath = snapMatch.evidencePath;
              evidenceBinding = 'snapshot_matched';
              reason = pkt.isSharedEvidence
                ? 'Matched shared validated chart snapshot value (not an independent confirmation).'
                : 'Matched concrete validated value in the active chart snapshot.';
            } else {
              state = 'unsupported';
              unsupported = true;
              reason =
                'No claim-specific evidence reference or matching verified snapshot value supports this finding.';
            }
          }
        }
      }

      const sharedKey = pkt.originatingSpecialistId
        ? `${findingSnapshotId ?? 'none'}::engine:${pkt.originatingSpecialistId}::${evidencePath ?? category}`
        : evidencePath
          ? `${findingSnapshotId ?? 'none'}::${evidencePath}`
          : null;

      findings.push({
        findingId: nextFindingId(),
        specialistId,
        specialistName,
        domain: category,
        statement,
        evidencePath,
        evidenceCategory: category,
        evidenceBinding,
        snapshotId: findingSnapshotId,
        verificationState: state,
        specialistCompleted: completed,
        isSharedEvidence: Boolean(pkt.isSharedEvidence),
        sharedEvidenceKey: sharedKey,
        incomplete,
        conflicting,
        unsupported,
        reason,
      });
    }
  }

  for (const conflict of input.synthesis.specialistConflicts ?? []) {
    const category = classifyCategory('', `${conflict.topic} ${conflict.summary}`);
    findings.push({
      findingId: nextFindingId(),
      specialistId: 'conflict_reconciler',
      specialistName: conflict.specialists.join(' vs '),
      domain: category,
      statement: conflict.summary,
      evidencePath: null,
      evidenceCategory: category,
      evidenceBinding: 'none',
      snapshotId: expectedSnapshotId,
      verificationState: 'conflicting',
      specialistCompleted: true,
      isSharedEvidence: false,
      sharedEvidenceKey: `${expectedSnapshotId ?? 'none'}::conflict:${conflict.topic}`,
      incomplete: false,
      conflicting: true,
      unsupported: false,
      reason: `Unresolved disagreement across ${conflict.specialists.join(' and ')}.`,
    });
  }

  for (const expected of input.expectedSpecialists ?? []) {
    if (!seenSpecialists.has(expected.specialistId)) {
      incompleteCoverage.push({
        specialistId: expected.specialistId,
        specialistName: expected.specialistName,
        reason: 'Expected specialist did not provide output for this analysis.',
      });
    }
  }

  const sortedIncomplete = incompleteCoverage.sort((a, b) =>
    a.specialistId.localeCompare(b.specialistId)
  );
  const sortedUnavailable = unavailableEvidence.sort(
    (a, b) => a.evidenceCategory.localeCompare(b.evidenceCategory) || a.reason.localeCompare(b.reason)
  );
  const sortedMismatches = snapshotMismatches.sort((a, b) =>
    a.specialistId.localeCompare(b.specialistId)
  );

  let coordinated: CoordinatedSpecialistEvidenceResult = {
    schemaVersion: SPECIALIST_COORDINATOR_SCHEMA_VERSION,
    snapshotId: expectedSnapshotId,
    ...buildGroupsAndSummary(findings, sortedIncomplete, sortedUnavailable, sortedMismatches),
    incompleteCoverage: sortedIncomplete,
    unavailableEvidence: sortedUnavailable,
    snapshotMismatches: sortedMismatches,
  };

  if (input.claimReport) {
    coordinated = reconcileClaimReportWithCoordination(coordinated, input.claimReport);
  }

  return coordinated;
}

function claimMatchesFindingPrecisely(
  claim: ClaimVerificationReport['claims'][number],
  finding: CoordinatedSpecialistFinding
): boolean {
  if (claim.evidencePath && finding.evidencePath && claim.evidencePath === finding.evidencePath) {
    return true;
  }
  const claimParent = claim.evidencePath?.split('.')[0] ?? '';
  const findingParent = finding.evidencePath?.split('.')[0] ?? '';
  const sameRoot =
    Boolean(claimParent && findingParent && claimParent === findingParent) ||
    claim.category === finding.evidenceCategory ||
    (claim.category === 'completed_candle' && finding.evidenceCategory === 'candle');
  if (!sameRoot) return false;

  const claimNums = extractNumbers(claim.statementExcerpt);
  const findingNums = extractNumbers(finding.statement);
  if (
    claimNums.length > 0 &&
    findingNums.length > 0 &&
    claimNums.some((cn) => findingNums.some((fn) => numericApproxEqual(cn, fn, 0.05, 0.002)))
  ) {
    return true;
  }

  const claimTokens = significantTokens(claim.statementExcerpt);
  const findingTokens = significantTokens(finding.statement);
  let overlap = 0;
  for (const tok of claimTokens) {
    if (findingTokens.has(tok)) overlap++;
  }
  return overlap >= 2;
}

/**
 * Reconciles a `ClaimVerificationReport` into an existing coordination result so that
 * rejected claims (`contradicted_by_snapshot` or `unsupported_by_snapshot`) can NEVER
 * remain `supported` via specialist agreement — without indiscriminately downgrading
 * unrelated findings that only share a broad root path.
 */
export function reconcileClaimReportWithCoordination(
  coordination: CoordinatedSpecialistEvidenceResult,
  claimReport: ClaimVerificationReport
): CoordinatedSpecialistEvidenceResult {
  if (!claimReport.verificationPerformed || claimReport.claims.length === 0) {
    return coordination;
  }

  const allFindings = [
    ...coordination.supportedFindings,
    ...coordination.contradictedFindings,
    ...coordination.unsupportedFindings,
    ...coordination.conflictingFindings,
  ].map((f) => ({ ...f }));

  for (const claim of claimReport.claims) {
    if (claim.status === 'supported_by_snapshot') continue;

    let matchedAny = false;
    for (const f of allFindings) {
      if (claimMatchesFindingPrecisely(claim, f)) {
        matchedAny = true;
        if (claim.status === 'contradicted_by_snapshot') {
          f.verificationState = 'contradicted';
          f.unsupported = true;
          f.reason = 'Contradicted by deterministic chart evidence verification.';
        } else if (f.verificationState === 'supported') {
          f.verificationState = 'unsupported';
          f.unsupported = true;
          f.reason = 'Not supported by deterministic chart evidence verification.';
        }
      }
    }

    if (!matchedAny) {
      allFindings.push({
        findingId: `csf_v_${allFindings.length + 1}`,
        specialistId: 'deterministic_claim_verifier',
        specialistName: 'Chart Evidence Verifier',
        domain: claim.category,
        statement: claim.statementExcerpt,
        evidencePath: claim.evidencePath,
        evidenceCategory:
          claim.category === 'completed_candle' || claim.category === 'forming_candle'
            ? 'candle'
            : claim.category === 'htf_confluence'
              ? 'htf'
              : claim.category,
        evidenceBinding: 'none',
        snapshotId: claimReport.snapshotId,
        verificationState:
          claim.status === 'contradicted_by_snapshot' ? 'contradicted' : 'unsupported',
        specialistCompleted: true,
        isSharedEvidence: false,
        sharedEvidenceKey: claim.evidencePath
          ? `${claimReport.snapshotId ?? 'none'}::${claim.evidencePath}`
          : null,
        incomplete: false,
        conflicting: false,
        unsupported: true,
        reason:
          claim.status === 'contradicted_by_snapshot'
            ? 'Contradicted by deterministic chart evidence verification.'
            : 'Unsupported by current chart evidence.',
      });
    }
  }

  return {
    schemaVersion: coordination.schemaVersion,
    snapshotId: coordination.snapshotId,
    ...buildGroupsAndSummary(
      allFindings,
      coordination.incompleteCoverage,
      coordination.unavailableEvidence,
      coordination.snapshotMismatches
    ),
    incompleteCoverage: coordination.incompleteCoverage,
    unavailableEvidence: coordination.unavailableEvidence,
    snapshotMismatches: coordination.snapshotMismatches,
  };
}

function scrubBriefMetadata(text: string): string {
  return text
    .replace(/\bev_[a-f0-9]{10,}(?:_b\d+)?\b/gi, 'current chart data')
    .replace(/\bclm_\d+\b/gi, '')
    .replace(/\bcsf_(?:v_)?\d+\b/gi, '')
    .replace(/\breq_[a-zA-Z0-9_-]+_iter\d+\b/gi, '')
    .replace(
      /\b(?:supported_by_snapshot|contradicted_by_snapshot|unsupported_by_snapshot|targeted_partial)\b/gi,
      ''
    )
    .replace(/\b(?:marketData|orderFlow|dataQuality|structure|identity)\.[a-zA-Z0-9_.[\]=-]+\b/g, 'chart data')
    .replace(/\bindicators\[uid=[^\]]+\](?:\.[a-zA-Z0-9_]+)?/g, 'indicator data')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Formats a compact, ID-free coordination brief for system-prompt grounding so the
 * model communicates supported evidence, contradictions, conflicts, unsupported
 * findings, incomplete coverage, and unavailable evidence honestly.
 */
export function formatCoordinatedEvidenceForPrompt(
  result: CoordinatedSpecialistEvidenceResult,
  maxChars = 1_200
): string {
  const lines: string[] = [];
  if (result.summary.supportedCount > 0) {
    lines.push(
      `Supported by current chart evidence (${result.summary.supportedCount} finding(s), ${result.summary.independentAgreementCount} topic(s) with distinct evidence sources${result.summary.repeatedEvidenceCount > 0 ? '; repeated shared evidence does not count as independent confirmation' : ''}).`
    );
  }
  if (result.contradictedFindings.length > 0) {
    lines.push(
      `Contradicted findings (DO NOT assert as facts): ${result.contradictedFindings
        .slice(0, 2)
        .map((f) => scrubBriefMetadata(f.statement).slice(0, 120))
        .join(' | ')}`
    );
  }
  if (result.conflictingFindings.length > 0) {
    lines.push(
      `Conflicting findings (explain both sides honestly, do not force consensus): ${result.conflictingFindings
        .slice(0, 2)
        .map((f) => scrubBriefMetadata(f.statement).slice(0, 120))
        .join(' | ')}`
    );
  }
  if (result.unsupportedFindings.length > 0) {
    lines.push(
      `Unsupported findings (insufficient verifiable chart evidence; DO NOT state as confirmed facts — repetition across perspectives does not validate them; omit or qualify clearly): ${result.unsupportedFindings
        .slice(0, 2)
        .map((f) => scrubBriefMetadata(f.statement).slice(0, 120))
        .join(' | ')}`
    );
  }
  if (result.incompleteCoverage.length > 0) {
    lines.push(
      `Incomplete specialist coverage (do not treat missing perspectives as agreement): ${result.incompleteCoverage
        .slice(0, 3)
        .map((c) => scrubBriefMetadata(c.specialistName))
        .join(', ')}.`
    );
  }
  if (result.unavailableEvidence.length > 0) {
    lines.push(
      `Unavailable evidence: ${result.unavailableEvidence
        .slice(0, 3)
        .map((u) => scrubBriefMetadata(u.reason).slice(0, 120))
        .join(' | ')}`
    );
  }
  if (result.snapshotMismatches.length > 0) {
    lines.push(
      'Some analytical perspectives referenced an outdated chart state and were excluded from verified support.'
    );
  }

  const out = lines.join('\n');
  if (out.length <= maxChars) return out;
  return maxChars <= 3 ? out.slice(0, maxChars) : `${out.slice(0, maxChars - 3)}...`;
}
