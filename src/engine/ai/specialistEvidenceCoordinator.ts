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
  if (
    /\b(bos|choch|mss|swing|fvg|fair\s+value\s+gap|order\s+block|zone|breakout|structure|regime)\b/i.test(
      statement
    )
  ) {
    return 'structure';
  }
  if (/\b(htf|higher[- ]timeframe)\b/i.test(statement)) {
    return 'htf';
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
    /\b(synthetic|demo|delayed|stale|missing|gap|repaint|lookahead|provenance|bar\s+count|bars\s+loaded)\b/i.test(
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
    if (typeof cursor !== 'object' || Array.isArray(cursor)) {
      return { found: false, value: undefined };
    }
    if (!Object.hasOwn(cursor, seg)) return { found: false, value: undefined };
    cursor = (cursor as Record<string, unknown>)[seg];
  }
  return { found: true, value: cursor };
}

function validateExplicitEvidenceReference(params: {
  statement: string;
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
    const resolved = resolveSnapshotPathValue(params.snapshot, ref.snapshotPath);
    if (!resolved.found || resolved.value === undefined) {
      return {
        matched: false,
        evidencePath: null,
        reason: 'Evidence reference path does not resolve in the active chart snapshot.',
      };
    }
    if (ref.observedValue !== undefined && !valuesMatchStrictly(ref.observedValue, resolved.value)) {
      return {
        matched: false,
        evidencePath: null,
        reason: 'Evidence reference value does not match the active chart snapshot.',
      };
    }
    if (resolved.value === null && ref.observedValue === undefined) {
      return {
        matched: false,
        evidencePath: null,
        reason: 'Evidence reference resolves to an unavailable value.',
      };
    }
    return { matched: true, evidencePath: ref.snapshotPath };
  }
  return { matched: false, evidencePath: null };
}

/**
 * Strictly matches a specialist finding string against concrete, verifiable values
 * inside `ChartEvidenceSnapshot`. Never treats generic feed metadata, RAG references,
 * or mere category presence as proof.
 */
function matchStatementAgainstSnapshot(
  category: CoordinatedEvidenceCategory,
  statement: string,
  snapshot: ChartEvidenceSnapshot
): { matched: boolean; evidencePath: string | null } {
  const lower = statement.toLowerCase();
  const nums = extractNumbers(statement);

  if (category === 'statistics' || category === 'strategy' || category === 'knowledge' || category === 'general') {
    return { matched: false, evidencePath: null };
  }

  if (category === 'identity') {
    const sym = snapshot.identity.symbol.toLowerCase();
    const tf = snapshot.identity.timeframe.toLowerCase();
    if (lower.includes(sym) || new RegExp(`\\b${tf}\\b`).test(lower)) {
      return { matched: true, evidencePath: 'identity' };
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'candle') {
    const isPrior = /\b(previous|prior|preceding)\s+(?:completed\s+)?(?:candle|bar)\b/i.test(statement);
    const isForming = /\b(forming|unclosed|incomplete|live)\s+(?:candle|bar)\b/i.test(statement);
    const targetBar = isForming
      ? snapshot.marketData.incompleteBar
      : isPrior
        ? snapshot.marketData.priorCompletedBar
        : snapshot.marketData.latestCompletedBar;
    const basePath = isForming
      ? 'marketData.incompleteBar'
      : isPrior
        ? 'marketData.priorCompletedBar'
        : 'marketData.latestCompletedBar';
    if (!targetBar || nums.length === 0) return { matched: false, evidencePath: null };

    const checkFields: Array<['o' | 'h' | 'l' | 'c', number]> = [
      ['o', targetBar.o],
      ['h', targetBar.h],
      ['l', targetBar.l],
      ['c', targetBar.c],
    ];
    for (const n of nums) {
      for (const [field, val] of checkFields) {
        if (numericApproxEqual(n, val, 0.05, 0.001)) {
          return { matched: true, evidencePath: `${basePath}.${field}` };
        }
      }
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'indicator') {
    if (nums.length === 0) return { matched: false, evidencePath: null };
    const isForming = /\b(forming|unclosed|incomplete)\b/i.test(statement);
    for (const ind of snapshot.indicators) {
      if (ind.status !== 'valid') continue;
      const matchesName =
        lower.includes(ind.id.toLowerCase()) || lower.includes(ind.name.toLowerCase());
      if (!matchesName) continue;
      const targetVal = isForming ? ind.formingBarValue : ind.value;
      if (targetVal === null || !Number.isFinite(targetVal)) continue;
      for (const n of nums) {
        if (numericApproxEqual(n, targetVal, 0.1, 0.005)) {
          return {
            matched: true,
            evidencePath: `indicators[uid=${ind.uid}].${isForming ? 'formingBarValue' : 'value'}`,
          };
        }
      }
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'structure') {
    // Match explicit structural event assertions against confirmedEvents
    const eventMatch = statement.match(/\b(BOS|CHoCH|MSS)\b/i);
    if (eventMatch) {
      const targetType = eventMatch[1].toUpperCase();
      const wantsBull = /\bbullish\b/i.test(statement);
      const wantsBear = /\bbearish\b/i.test(statement);
      const matchedEvent = snapshot.structure.confirmedEvents.find((ev) => {
        if (ev.type.toUpperCase() !== targetType) return false;
        if (wantsBull && ev.direction !== 'BULLISH') return false;
        if (wantsBear && ev.direction !== 'BEARISH') return false;
        if (nums.length > 0 && !nums.some((n) => numericApproxEqual(n, ev.level, 0.05, 0.001))) {
          return false;
        }
        return true;
      });
      if (matchedEvent) {
        return { matched: true, evidencePath: 'structure.confirmedEvents' };
      }
      return { matched: false, evidencePath: null };
    }
    // Match explicit regime assertion against snapshot.structure.regime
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
    const htf = snapshot.structure.higherTimeframeConfluence;
    if (!htf.verified) return { matched: false, evidencePath: null };
    if (htf.timeframe && lower.includes(htf.timeframe.toLowerCase())) {
      return { matched: true, evidencePath: 'structure.higherTimeframeConfluence' };
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'order_flow') {
    const of = snapshot.orderFlow;
    if (nums.length === 0) return { matched: false, evidencePath: null };
    if (/\bcvd\b/i.test(statement) && of.cvdAvailable && of.takerVolumeVerified && of.cvd !== null) {
      if (nums.some((n) => numericApproxEqual(n, of.cvd as number, 0.5, 0.005))) {
        return { matched: true, evidencePath: 'orderFlow.cvd' };
      }
    }
    if (/\b(poc|vah|val|volume\s+profile)\b/i.test(statement) && of.volumeProfileAvailable && of.volumeProfile) {
      const vp = of.volumeProfile;
      if (/\bpoc\b/i.test(statement) && nums.some((n) => numericApproxEqual(n, vp.poc, 0.1, 0.002))) {
        return { matched: true, evidencePath: 'orderFlow.volumeProfile.poc' };
      }
      if (/\bvah\b/i.test(statement) && nums.some((n) => numericApproxEqual(n, vp.vah, 0.1, 0.002))) {
        return { matched: true, evidencePath: 'orderFlow.volumeProfile.vah' };
      }
      if (/\bval\b/i.test(statement) && nums.some((n) => numericApproxEqual(n, vp.val, 0.1, 0.002))) {
        return { matched: true, evidencePath: 'orderFlow.volumeProfile.val' };
      }
    }
    return { matched: false, evidencePath: null };
  }

  if (category === 'data_quality') {
    if (snapshot.dataQuality.isDemoSample && /\b(demo|synthetic|sample)\b/i.test(statement)) {
      return { matched: true, evidencePath: 'dataQuality.isDemoSample' };
    }
    if (snapshot.dataQuality.isDelayedOrEod && /\b(delayed|eod|end-of-day)\b/i.test(statement)) {
      return { matched: true, evidencePath: 'dataQuality.isDelayedOrEod' };
    }
    if (
      /\b\d+\s+bars?\b/i.test(statement) &&
      nums.some((n) => n === snapshot.marketData.barCount)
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
                explicitRef.reason ??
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
