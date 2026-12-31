/**
 * MEVO CHARTS — Batch 4.5C: Deterministic Specialist Evidence Coordination
 *
 * Reconciles outputs from existing deterministic MEVO specialists against a
 * validated `ChartEvidenceSnapshot` and optional Batch 4.5B `ClaimVerificationReport`.
 *
 * Guarantees:
 *  - Zero network calls, zero extra Gemini calls, zero duplicate quant calculations.
 *  - Specialist agreement NEVER proves a market fact or overrides chart evidence.
 *  - Repeating the same underlying evidence through multiple specialists does NOT
 *    count as independent confirmation.
 *  - Conflicting conclusions remain explicitly conflicting.
 *  - Missing, unavailable, failed, or non-executed specialists are recorded as
 *    incomplete coverage rather than silent agreement.
 *  - Findings originating from mismatched snapshot IDs fail closed.
 *  - Deterministic aggregation and stable sorting with zero arbitrary confidence scores.
 *  - User-facing prompt formatting strips all internal IDs, paths, and status enums.
 */

import type { ChartEvidenceSnapshot } from './chartEvidenceSnapshot.ts';
import type { ClaimVerificationReport } from './claimEvidenceVerifier.ts';
import type {
  SpecialistCollaborationPacket,
  StructuredEvidenceSynthesis,
} from './skills/types.ts';

export const SPECIALIST_COORDINATOR_SCHEMA_VERSION = '4.5c.1' as const;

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

export interface CoordinatedSpecialistFinding {
  findingId: string;
  specialistId: string;
  specialistName: string;
  domain: string;
  statement: string;
  evidencePath: string | null;
  evidenceCategory: CoordinatedEvidenceCategory;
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
  /** Optional per-specialist snapshot IDs when packets originated from separate snapshots. */
  specialistSnapshotIds?: Readonly<Record<string, string | null>>;
  /** Optional roster of expected specialists to record missing members as incomplete coverage. */
  expectedSpecialists?: ReadonlyArray<ExpectedSpecialistRef>;
}

const BULLISH_RE = /\b(bullish|uptrend|breakout\s+up|higher\s+highs|positive\s+delta|buying\s+pressure|oversold)\b/i;
const BEARISH_RE = /\b(bearish|downtrend|breakdown|lower\s+lows|negative\s+delta|selling\s+pressure|overbought)\b/i;

function classifyCategory(skillId: string, statement: string): CoordinatedEvidenceCategory {
  if (skillId.includes('order_flow') || /\b(cvd|delta|footprint|l2|order\s*book|volume\s+profile|poc|vah|val)\b/i.test(statement)) {
    return 'order_flow';
  }
  if (skillId.includes('structure') || /\b(bos|choch|mss|swing|fvg|fair\s+value\s+gap|order\s+block|zone|breakout|structure)\b/i.test(statement)) {
    return 'structure';
  }
  if (/\b(htf|higher[- ]timeframe)\b/i.test(statement)) {
    return 'htf';
  }
  if (skillId.includes('indicator') || /\b(rsi|ema|sma|macd|vwap|atr|adx|bollinger|supertrend|stoch)\b/i.test(statement)) {
    return 'indicator';
  }
  if (skillId.includes('strategy') || /\b(backtest|sharpe|in[- ]sample|out[- ]of[- ]sample|walk[- ]forward)\b/i.test(statement)) {
    return 'strategy';
  }
  if (skillId.includes('quant') || /\b(p-value|t-test|significant|correlation|variance|volatility|skew|kurtosis)\b/i.test(statement)) {
    return 'statistics';
  }
  if (skillId.includes('auditor') || /\b(synthetic|demo|delayed|stale|missing|gap|repaint|lookahead|provenance)\b/i.test(statement)) {
    return 'data_quality';
  }
  if (/\b(candle|close|open|high|low|ohlc|bar)\b/i.test(statement)) {
    return 'candle';
  }
  if (/\b(knowledge\s+spec|textbook|definition)\b/i.test(statement)) {
    return 'knowledge';
  }
  return 'general';
}

function inferEvidencePath(
  category: CoordinatedEvidenceCategory,
  snapshot: ChartEvidenceSnapshot | null
): string | null {
  if (!snapshot) return null;
  switch (category) {
    case 'identity':
      return 'identity';
    case 'candle':
      return 'marketData.latestCompletedBar';
    case 'indicator':
      return 'indicators';
    case 'structure':
      return 'structure';
    case 'htf':
      return 'structure.higherTimeframeConfluence';
    case 'order_flow':
      return 'orderFlow';
    case 'data_quality':
      return 'dataQuality';
    default:
      return null;
  }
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

function isPacketCompleted(pkt: SpecialistCollaborationPacket): boolean {
  const st = pkt.executionState;
  if (
    st === 'failed' ||
    st === 'unavailable' ||
    st === 'insufficient_data' ||
    st === 'configured_not_executed'
  ) {
    return false;
  }
  return pkt.validationStatus !== 'unavailable';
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
        // Never overwrite an authoritative deterministic contradiction!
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

    // Critical coordination rules: contradiction > conflict > unsupported > unavailable > incomplete > supported.
    // Majority vote or repetition can NEVER override a deterministic contradiction or unsupport.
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

    if (!completed) {
      incompleteCoverage.push({
        specialistId,
        specialistName,
        reason:
          pkt.missingInformation[0] ||
          `Specialist did not complete with full evidence (${pkt.executionState ?? pkt.validationStatus}).`,
      });
    }

    for (const miss of pkt.missingInformation) {
      const cat = classifyCategory(specialistId, miss);
      pushUnavailable(cat, miss);
    }

    const statementList = pkt.findings.length > 0 ? pkt.findings : [];
    if (statementList.length === 0) {
      incompleteCoverage.push({
        specialistId,
        specialistName,
        reason: 'Specialist returned no findings.',
      });
      continue;
    }

    for (const rawStatement of statementList) {
      const statement = rawStatement.trim();
      if (!statement) continue;

      const category = classifyCategory(specialistId, statement);
      const topicKey = normalizeTopicKey(category, statement);
      const evidencePath = inferEvidencePath(category, input.snapshot);
      const sharedKey = pkt.originatingSpecialistId
        ? `${findingSnapshotId ?? 'none'}::engine:${pkt.originatingSpecialistId}::${evidencePath ?? category}`
        : evidencePath
          ? `${findingSnapshotId ?? 'none'}::${evidencePath}`
          : null;

      let state: CoordinatedFindingStatus;
      let reason: string;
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
      } else if (!completed) {
        const avail = isCategoryAvailableInSnapshot(category, topicKey, input.snapshot);
        state = avail.available ? 'incomplete' : 'unavailable';
        incomplete = true;
        unsupported = true;
        reason = avail.reason ?? `Specialist execution incomplete (${pkt.executionState ?? pkt.validationStatus}).`;
      } else {
        const avail = isCategoryAvailableInSnapshot(category, topicKey, input.snapshot);
        if (!avail.available) {
          state = 'unavailable';
          unsupported = true;
          reason = avail.reason ?? 'Required chart evidence is unavailable.';
          pushUnavailable(category, reason);
        } else if (pkt.validationStatus === 'challenged') {
          state = 'unsupported';
          unsupported = true;
          reason = pkt.limitations[0] || 'Flagged by validation auditor as requiring caution.';
        } else {
          // Only mark supported when validated snapshot explicitly covers this category and has verified provenance or calculated data
          const hasVerifiableBasis =
            category === 'data_quality' ||
            category === 'candle' ||
            category === 'indicator' ||
            category === 'structure' ||
            category === 'order_flow' ||
            category === 'htf' ||
            category === 'statistics' ||
            category === 'strategy';
          if (hasVerifiableBasis && pkt.sourceEvidence.length > 0) {
            state = 'supported';
            reason = pkt.isSharedEvidence
              ? 'Grounded in shared validated chart evidence (not an independent confirmation).'
              : 'Grounded in validated chart evidence.';
          } else {
            state = 'unsupported';
            unsupported = true;
            reason = 'Finding lacks direct verifiable chart evidence in the current snapshot.';
          }
        }
      }

      findings.push({
        findingId: nextFindingId(),
        specialistId,
        specialistName,
        domain: category,
        statement,
        evidencePath,
        evidenceCategory: category,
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

  // Record explicit specialist conflicts synthesized by Batch 4.3 collaboration
  for (const conflict of input.synthesis.specialistConflicts ?? []) {
    const category = classifyCategory('', `${conflict.topic} ${conflict.summary}`);
    findings.push({
      findingId: nextFindingId(),
      specialistId: 'conflict_reconciler',
      specialistName: conflict.specialists.join(' vs '),
      domain: category,
      statement: conflict.summary,
      evidencePath: inferEvidencePath(category, input.snapshot),
      evidenceCategory: category,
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

  // Record any expected specialists that are missing from execution
  for (const expected of input.expectedSpecialists ?? []) {
    if (!seenSpecialists.has(expected.specialistId)) {
      incompleteCoverage.push({
        specialistId: expected.specialistId,
        specialistName: expected.specialistName,
        reason: 'Expected specialist did not provide output for this analysis.',
      });
    }
  }

  // Reconcile against deterministic Batch 4.5B claim verification report when provided
  let coordinated: CoordinatedSpecialistEvidenceResult = {
    schemaVersion: SPECIALIST_COORDINATOR_SCHEMA_VERSION,
    snapshotId: expectedSnapshotId,
    ...buildGroupsAndSummary(
      findings,
      incompleteCoverage.sort((a, b) => a.specialistId.localeCompare(b.specialistId)),
      unavailableEvidence.sort(
        (a, b) =>
          a.evidenceCategory.localeCompare(b.evidenceCategory) || a.reason.localeCompare(b.reason)
      ),
      snapshotMismatches.sort((a, b) => a.specialistId.localeCompare(b.specialistId))
    ),
    incompleteCoverage: incompleteCoverage.sort((a, b) =>
      a.specialistId.localeCompare(b.specialistId)
    ),
    unavailableEvidence: unavailableEvidence.sort(
      (a, b) =>
        a.evidenceCategory.localeCompare(b.evidenceCategory) || a.reason.localeCompare(b.reason)
    ),
    snapshotMismatches: snapshotMismatches.sort((a, b) =>
      a.specialistId.localeCompare(b.specialistId)
    ),
  };

  if (input.claimReport) {
    coordinated = reconcileClaimReportWithCoordination(coordinated, input.claimReport);
  }

  return coordinated;
}

/**
 * Reconciles a `ClaimVerificationReport` into an existing coordination result so that
 * any claim rejected (`contradicted_by_snapshot` or `unsupported_by_snapshot`) by the
 * deterministic Batch 4.5B verifier can NEVER remain `supported` via specialist agreement.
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
      const samePath =
        claim.evidencePath !== null &&
        f.evidencePath !== null &&
        (claim.evidencePath === f.evidencePath ||
          claim.evidencePath.startsWith(`${f.evidencePath}.`) ||
          claim.evidencePath.startsWith(`${f.evidencePath}[`));

      if (samePath) {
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

/**
 * Formats a compact, ID-free coordination brief for system-prompt grounding so the
 * model communicates conflicts, unsupported points, and incomplete coverage honestly.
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
        .map((f) => f.statement)
        .join(' | ')}`
    );
  }
  if (result.conflictingFindings.length > 0) {
    lines.push(
      `Conflicting findings (explain both sides honestly, do not force consensus): ${result.conflictingFindings
        .slice(0, 2)
        .map((f) => f.statement)
        .join(' | ')}`
    );
  }
  if (result.incompleteCoverage.length > 0) {
    lines.push(
      `Incomplete specialist coverage (do not treat missing perspectives as agreement): ${result.incompleteCoverage
        .slice(0, 3)
        .map((c) => c.specialistName)
        .join(', ')}.`
    );
  }
  if (result.unavailableEvidence.length > 0) {
    lines.push(
      `Unavailable evidence: ${result.unavailableEvidence
        .slice(0, 3)
        .map((u) => u.reason)
        .join(' | ')}`
    );
  }
  if (result.snapshotMismatches.length > 0) {
    lines.push(
      'Some analytical perspectives referenced an outdated chart state and were excluded from verified support.'
    );
  }

  const out = lines.join('\n');
  return out.length > maxChars ? `${out.slice(0, maxChars - 3)}...` : out;
}
