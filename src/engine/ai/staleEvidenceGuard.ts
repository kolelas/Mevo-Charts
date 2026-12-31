/**
 * MEVO CHARTS — Batch 4.5D: Stale Evidence & Chart-Change Protection
 *
 * Pure, deterministic lifecycle guard that reuses `ChartEvidenceSnapshot` and
 * `compareChartEvidenceSnapshots()` from Batch 4.5A (zero duplicate hashing).
 *
 * Guarantees:
 *  - Prevents displaying chart-audited analysis produced against a chart that
 *    changed materially during generation or before final client delivery.
 *  - Protects against conversation switching, superseded requests, cancelled
 *    generations, snapshot ID mismatches, truncated audits, and duplicate completions.
 *  - Emits natural trader-facing explanations with ZERO internal IDs or status enums.
 *  - Never triggers an automatic retry Gemini request.
 */

import {
  compareChartEvidenceSnapshots,
  type ChartEvidenceDiff,
  type ChartEvidenceSnapshot,
} from './chartEvidenceSnapshot.ts';
import type { ClaimVerificationSummary } from './claimEvidenceVerifier.ts';

export type SnapshotDiffDimension = ChartEvidenceDiff['changedDimensions'][number];

export type StaleEvidenceReason =
  | 'symbol_changed'
  | 'timeframe_changed'
  | 'market_or_contract_changed'
  | 'bars_changed'
  | 'completed_bar_changed'
  | 'forming_bar_changed'
  | 'indicators_changed'
  | 'drawings_or_structure_changed'
  | 'order_flow_or_volume_changed'
  | 'freshness_or_provenance_changed'
  | 'snapshot_id_mismatch'
  | 'snapshot_unavailable'
  | 'conversation_switched'
  | 'request_superseded'
  | 'request_cancelled'
  | 'duplicate_completion'
  | 'verification_truncated'
  | 'unknown_chart_change';

export interface EvidenceTurnIdentity {
  requestId: string;
  conversationId: string;
  iteration: number;
  snapshotId: string | null;
  symbol: string;
  timeframe: string;
  marketType: string;
  seriesType: string | null;
  contractType: string | null;
  pair: string | null;
  freshnessBand: string | null;
  provenanceVerified: boolean;
}

export interface StaleDeliveryGateInput {
  expected: EvidenceTurnIdentity;
  expectedSnapshot: ChartEvidenceSnapshot | null;
  currentConversationId: string;
  latestRequestId: string;
  aborted: boolean;
  alreadyPublished: boolean;
  currentSnapshot: ChartEvidenceSnapshot | null;
  serverClaimVerification: ClaimVerificationSummary | null;
  snapshotBuildFailed?: boolean;
}

export interface StaleDeliveryGateResult {
  allowed: boolean;
  isStale: boolean;
  /** True when delivery must be silently dropped (switched conv, superseded, cancelled, duplicate). */
  suppressSilently: boolean;
  reasons: StaleEvidenceReason[];
  changedDimensions: SnapshotDiffDimension[];
  userMessage: string | null;
}

export interface StaleResponseRecord {
  suppressed: boolean;
  reasons: StaleEvidenceReason[];
  changedDimensions: SnapshotDiffDimension[];
  userMessage: string;
  expectedSnapshotId: string | null;
  currentSnapshotId: string | null;
}

export function createEvidenceTurnIdentity(params: {
  requestId: string;
  conversationId: string;
  iteration: number;
  snapshot: ChartEvidenceSnapshot | null;
}): EvidenceTurnIdentity {
  const s = params.snapshot;
  return {
    requestId: params.requestId,
    conversationId: params.conversationId,
    iteration: params.iteration,
    snapshotId: s?.snapshotId ?? null,
    symbol: s?.identity.symbol ?? '',
    timeframe: s?.identity.timeframe ?? '',
    marketType: s?.identity.marketType ?? '',
    seriesType: s?.identity.seriesType ?? null,
    contractType: s?.identity.contractType ?? null,
    pair: s?.identity.pair ?? null,
    freshnessBand: s?.marketData.freshnessBand ?? null,
    provenanceVerified: Boolean(s?.marketData.provenance.verified),
  };
}

function mapDimensionToReason(dim: SnapshotDiffDimension): StaleEvidenceReason {
  switch (dim) {
    case 'symbol':
      return 'symbol_changed';
    case 'timeframe':
      return 'timeframe_changed';
    case 'marketType':
    case 'exchange':
    case 'chartType':
    case 'mode':
    case 'replay':
      return 'market_or_contract_changed';
    case 'bars':
      return 'bars_changed';
    case 'completedBar':
      return 'completed_bar_changed';
    case 'formingBar':
      return 'forming_bar_changed';
    case 'indicators':
      return 'indicators_changed';
    case 'drawings':
    case 'overlays':
    case 'structure':
      return 'drawings_or_structure_changed';
    case 'orderFlow':
      return 'order_flow_or_volume_changed';
    case 'freshness':
    case 'dataQuality':
      return 'freshness_or_provenance_changed';
    default:
      return 'unknown_chart_change';
  }
}

export function describeChangedEvidenceForUser(
  reasons: readonly StaleEvidenceReason[]
): string {
  const labels: string[] = [];
  const pushOnce = (label: string) => {
    if (!labels.includes(label)) labels.push(label);
  };
  for (const r of reasons) {
    switch (r) {
      case 'symbol_changed':
        pushOnce('the symbol changed');
        break;
      case 'timeframe_changed':
        pushOnce('the timeframe changed');
        break;
      case 'market_or_contract_changed':
        pushOnce('the market or contract settings changed');
        break;
      case 'bars_changed':
        pushOnce('new market bars loaded');
        break;
      case 'completed_bar_changed':
        pushOnce('a completed candle updated');
        break;
      case 'forming_bar_changed':
        pushOnce('the forming candle updated');
        break;
      case 'indicators_changed':
        pushOnce('indicators changed');
        break;
      case 'drawings_or_structure_changed':
        pushOnce('chart drawings or structure levels changed');
        break;
      case 'order_flow_or_volume_changed':
        pushOnce('volume or order-flow data changed');
        break;
      case 'freshness_or_provenance_changed':
        pushOnce('the data freshness or feed status changed');
        break;
      case 'snapshot_unavailable':
        pushOnce('the current chart state could not be verified');
        break;
      default:
        pushOnce('the chart data updated');
        break;
    }
  }
  if (labels.length === 0) return 'the chart data changed';
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, 2).join(', ')}, and other chart details updated`;
}

/**
 * Evaluates whether a buffered chart-evidence-audited read-only response is still
 * safe to deliver to the active conversation.
 */
export function evaluateEvidenceFreshnessGate(
  input: StaleDeliveryGateInput
): StaleDeliveryGateResult {
  if (input.aborted) {
    return {
      allowed: false,
      isStale: true,
      suppressSilently: true,
      reasons: ['request_cancelled'],
      changedDimensions: [],
      userMessage: null,
    };
  }

  if (input.alreadyPublished) {
    return {
      allowed: false,
      isStale: true,
      suppressSilently: true,
      reasons: ['duplicate_completion'],
      changedDimensions: [],
      userMessage: null,
    };
  }

  if (input.currentConversationId !== input.expected.conversationId) {
    return {
      allowed: false,
      isStale: true,
      suppressSilently: true,
      reasons: ['conversation_switched'],
      changedDimensions: [],
      userMessage: null,
    };
  }

  if (input.latestRequestId !== input.expected.requestId) {
    return {
      allowed: false,
      isStale: true,
      suppressSilently: true,
      reasons: ['request_superseded'],
      changedDimensions: [],
      userMessage: null,
    };
  }

  const verification = input.serverClaimVerification;
  if (!verification?.audited) {
    // Non-audited responses (educational, clarification, actions, missing snapshot) pass through.
    return {
      allowed: true,
      isStale: false,
      suppressSilently: false,
      reasons: [],
      changedDimensions: [],
      userMessage: null,
    };
  }

  if (input.expected.snapshotId && verification.snapshotId !== input.expected.snapshotId) {
    return {
      allowed: false,
      isStale: true,
      suppressSilently: false,
      reasons: ['snapshot_id_mismatch'],
      changedDimensions: ['evidence'],
      userMessage:
        'The chart evidence used for this analysis no longer matched the active chart state, so I withheld the outdated result. Ask again for a fresh analysis.',
    };
  }

  if (input.snapshotBuildFailed || !input.currentSnapshot) {
    return {
      allowed: false,
      isStale: true,
      suppressSilently: false,
      reasons: ['snapshot_unavailable'],
      changedDimensions: ['evidence'],
      userMessage:
        'I could not confirm that the current chart state still matches what was analyzed, so I withheld those chart-specific statements. Try again once the chart finishes loading.',
    };
  }

  const reasons: StaleEvidenceReason[] = [];
  let changedDimensions: SnapshotDiffDimension[] = [];

  if (input.expectedSnapshot) {
    const diff = compareChartEvidenceSnapshots(input.expectedSnapshot, input.currentSnapshot);
    if (!diff.sameState) {
      changedDimensions = [...diff.changedDimensions];
      for (const dim of diff.changedDimensions) {
        const mapped = mapDimensionToReason(dim);
        if (!reasons.includes(mapped)) reasons.push(mapped);
      }
    }
  } else if (input.expected.snapshotId !== input.currentSnapshot.snapshotId) {
    changedDimensions = ['evidence'];
    reasons.push('unknown_chart_change');
  }

  if (reasons.length > 0) {
    const changeSummary = describeChangedEvidenceForUser(reasons);
    return {
      allowed: false,
      isStale: true,
      suppressSilently: false,
      reasons,
      changedDimensions,
      userMessage: `The chart changed while this analysis was being prepared (${changeSummary}), so I withheld the outdated result instead of showing stale findings. Ask again whenever you would like a fresh analysis.`,
    };
  }

  if (verification.truncatedClaims) {
    return {
      allowed: false,
      isStale: false,
      suppressSilently: false,
      reasons: ['verification_truncated'],
      changedDimensions: [],
      userMessage:
        'This response exceeded the verification limits, so specific chart statements could not be safely confirmed and the response was withheld. Please ask a shorter, focused question about a specific candle, indicator, or structure level.',
    };
  }

  return {
    allowed: true,
    isStale: false,
    suppressSilently: false,
    reasons: [],
    changedDimensions: [],
    userMessage: null,
  };
}

/**
 * Lightweight per-conversation active-request tracker that prevents older requests
 * from publishing after newer ones and blocks duplicate final completions.
 */
export interface ActiveRequestTracker {
  register(conversationId: string, requestId: string): void;
  getLatest(conversationId: string): string;
  isLatest(conversationId: string, requestId: string): boolean;
  markPublished(requestId: string): boolean;
  hasPublished(requestId: string): boolean;
}

export function createActiveRequestTracker(): ActiveRequestTracker {
  const latestByConv = new Map<string, string>();
  const published = new Set<string>();
  return {
    register(conversationId: string, requestId: string) {
      latestByConv.set(conversationId, requestId);
    },
    getLatest(conversationId: string) {
      return latestByConv.get(conversationId) ?? '';
    },
    isLatest(conversationId: string, requestId: string) {
      return latestByConv.get(conversationId) === requestId;
    },
    markPublished(requestId: string) {
      if (published.has(requestId)) return false;
      published.add(requestId);
      // Bounded memory: keep the most recent 128 completed IDs
      if (published.size > 128) {
        const oldest = published.values().next().value;
        if (oldest !== undefined) published.delete(oldest);
      }
      return true;
    },
    hasPublished(requestId: string) {
      return published.has(requestId);
    },
  };
}
