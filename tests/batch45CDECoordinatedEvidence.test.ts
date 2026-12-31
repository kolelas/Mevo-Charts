import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import { createAiChatHandler, type GeminiInteractionsClientLike } from '../server/aiChatHandler.ts';
import type { ConnectedAiModel } from '../server/aiModels.ts';
import { interpretUserPromptDeterministic } from '../server/aiSemanticInterpreter.ts';
import { ConcurrencyGuard } from '../server/requestProtection.ts';
import {
  buildChartEvidenceSnapshot,
  type ChartEvidenceSnapshot,
} from '../src/engine/ai/chartEvidenceSnapshot.ts';
import {
  CLAIM_VERIFIER_LIMITS,
  type ClaimVerificationReport,
  type ClaimVerificationSummary,
  verifyClaimsAgainstSnapshot,
} from '../src/engine/ai/claimEvidenceVerifier.ts';
import {
  detectAmbiguousReferenceNeedingClarification,
  detectAndResolveFollowUp,
  formatConversationalGroundingContract,
  sanitizeUserFacingMetadata,
} from '../src/engine/ai/conversationalGrounding.ts';
import { createEmptyConversationMemory } from '../src/engine/ai/conversationMemory.ts';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator.ts';
import type {
  SpecialistCollaborationPacket,
  StructuredEvidenceSynthesis,
} from '../src/engine/ai/skills/types.ts';
import {
  coordinateSpecialistEvidence,
  formatCoordinatedEvidenceForPrompt,
  reconcileClaimReportWithCoordination,
} from '../src/engine/ai/specialistEvidenceCoordinator.ts';
import {
  createActiveRequestTracker,
  createEvidenceTurnIdentity,
  evaluateEvidenceFreshnessGate,
} from '../src/engine/ai/staleEvidenceGuard.ts';
import type { AdapterMeta, Bar, ChartConfig } from '../src/types/mevo.ts';

const HOUR_MS = 3_600_000;
const BASE_TIME = Date.UTC(2026, 0, 1, 0, 0, 0);

const TEST_MODELS: ConnectedAiModel[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'H4',
    tier: 'primary',
    connected: true,
    latencyMs: 10,
    description: 'Primary test model',
  } as unknown as ConnectedAiModel,
  {
    id: 'gemini-4-helium',
    label: 'Gemini 4 Helium',
    shortLabel: 'He4',
    tier: 'secondary',
    connected: true,
    latencyMs: 14,
    description: 'Secondary test model',
  } as unknown as ConnectedAiModel,
  {
    id: 'gemini-flash-latest',
    label: 'Gemini Flash Latest',
    shortLabel: 'FL',
    tier: 'fast',
    connected: true,
    latencyMs: 12,
    description: 'Fallback test model',
  } as unknown as ConnectedAiModel,
];

function makeChart(overrides?: Partial<ChartConfig>): ChartConfig {
  return {
    id: 'chart_b45cde',
    symbol: 'BTCUSDT',
    marketType: 'spot',
    tf: '1h',
    type: 'candle',
    seriesType: 'kline',
    indicators: [
      { uid: 'ind_rsi_14', id: 'rsi', name: 'RSI', period: 14, visible: true },
    ],
    drawings: [],
    logScale: false,
    autoScale: true,
    showFootprint: false,
    ...overrides,
  } as unknown as ChartConfig;
}

function makeBars(count = 60, openLast = true, priceOffset = 0): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < count; i++) {
    const o = 64_000 + priceOffset + i * 20;
    const c = o + (i % 2 === 0 ? 45 : -20);
    const openT = BASE_TIME + i * HOUR_MS;
    const isLastOpen = openLast && i === count - 1;
    const v = 150 + i;
    const buyVol = v * 0.52;
    const sellVol = v - buyVol;
    bars.push({
      t: openT,
      closeTime: isLastOpen ? openT + HOUR_MS * 2 : openT + HOUR_MS - 1,
      o,
      h: Math.max(o, c) + 120,
      l: Math.min(o, c) - 100,
      c,
      v,
      buyVol,
      sellVol,
      delta: buyVol - sellVol,
      isClosed: !isLastOpen,
      volumeClass: 'ACTUAL_EXCHANGE_BASE',
      marketType: 'spot',
    });
  }
  return bars;
}

function makeMeta(overrides?: Partial<AdapterMeta>): AdapterMeta {
  return {
    provider: 'Binance Spot Public Market Data',
    exchange: 'BINANCE-SPOT',
    marketType: 'spot',
    seriesType: 'kline',
    status: 'LIVE',
    layersLoaded: ['rest'],
    hasL2: false,
    hasFootprint: false,
    resolution: '1h',
    timestamp: new Date(BASE_TIME + 59 * HOUR_MS).toISOString(),
    ...overrides,
  };
}

function makeSnapshot(opts?: {
  chart?: ChartConfig;
  bars?: Bar[];
  meta?: AdapterMeta;
  overlays?: { showVP: boolean; showSessions: boolean; showDrawings: boolean };
  nowMs?: number;
}): ChartEvidenceSnapshot {
  return buildChartEvidenceSnapshot({
    chart: opts?.chart ?? makeChart(),
    bars: opts?.bars ?? makeBars(60, true),
    meta: opts?.meta ?? makeMeta(),
    overlays: opts?.overlays ?? { showVP: true, showSessions: false, showDrawings: true },
    nowMs: opts?.nowMs ?? BASE_TIME + 59 * HOUR_MS + 5_000,
  });
}

function makePacket(overrides: Partial<SpecialistCollaborationPacket>): SpecialistCollaborationPacket {
  return {
    skillId: 'technical_indicator_engineering',
    skillName: 'Indicator Specialist',
    skillVersion: '1.0',
    analysisPerformed: 'Deterministic analysis',
    sourceEvidence: ['snapshot'],
    calculationsUsed: ['deterministic'],
    findings: [],
    limitations: [],
    missingInformation: [],
    validationStatus: 'verified',
    executionState: 'completed',
    ...overrides,
  };
}

function makeSynthesis(
  packets: SpecialistCollaborationPacket[],
  overrides?: Partial<StructuredEvidenceSynthesis>
): StructuredEvidenceSynthesis {
  return {
    planId: 'plan_test',
    primarySkillId: 'chart_intelligence',
    evidenceSupportLevel: 'Strongly supported',
    specialistPackets: packets,
    auditorChallenges: [],
    specialistConflicts: [],
    facts: [],
    directObservations: [],
    calculatedMetrics: [],
    interpretations: [],
    hypotheses: [],
    unavailableInformation: [],
    methodologyNote: 'Test synthesis',
    ...overrides,
  };
}

interface ParsedSseEvent {
  type?: string;
  text?: string;
  evidenceAuditPending?: boolean;
  claimVerification?: ClaimVerificationSummary | null;
  fromModel?: string;
  toModel?: string;
  [key: string]: unknown;
}

function makeSseMockRes() {
  const chunks: string[] = [];
  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader: () => res,
    flushHeaders: () => {},
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      chunks.push(JSON.stringify(body));
      this.writableEnded = true;
      return this;
    },
    write(chunk: string) {
      chunks.push(chunk);
      return true;
    },
    end() {
      this.writableEnded = true;
      return this;
    },
    on: () => res,
    off: () => res,
    removeListener: () => res,
  };
  return {
    res: res as unknown as Response,
    chunks,
    events(): ParsedSseEvent[] {
      const out: ParsedSseEvent[] = [];
      const raw = chunks.join('');
      for (const block of raw.split('\n\n')) {
        for (const line of block.split('\n')) {
          if (line.startsWith('data: ')) {
            out.push(JSON.parse(line.slice(6)) as ParsedSseEvent);
          }
        }
      }
      return out;
    },
  };
}

function makeHandlerWithClient(fakeClient: GeminiInteractionsClientLike) {
  return createAiChatHandler({
    createGeminiClient: () => fakeClient,
    discoverConnectedModels: async () => ({
      models: TEST_MODELS,
      error: null,
    }),
    concurrencyGuard: new ConcurrencyGuard(8, 8),
    requestTimeoutMs: 15_000,
    firstTokenTimeoutMs: 5_000,
    actionTimeoutMs: 15_000,
    formatErrorMessage: (err) => ({
      status: 500,
      message: err instanceof Error ? err.message : String(err),
    }),
    interpretPrompt: async ({ prompt, history, conversationMemory }) =>
      interpretUserPromptDeterministic({ prompt, history, conversationMemory }),
  });
}

function makeTextStreamClient(
  text: string,
  onCreate?: (params: { model: string; system_instruction?: string; input?: unknown }) => void
): GeminiInteractionsClientLike {
  return {
    interactions: {
      async create(params) {
        onCreate?.(params);
        async function* gen() {
          yield { event_type: 'step.delta', delta: { type: 'text', text } };
          yield { event_type: 'interaction.complete' };
        }
        return gen();
      },
    },
  };
}

describe('Batch 4.5C — Specialist Evidence Coordination', () => {
  it('recognizes independent agreement across distinct evidence sources', () => {
    const snapshot = makeSnapshot();
    const synthesis = makeSynthesis([
      makePacket({
        skillId: 'technical_indicator_engineering',
        skillName: 'Indicator Specialist',
        specialistId: 'indicator_engineering_engine',
        findings: ['RSI is in a neutral bullish momentum zone.'],
      }),
      makePacket({
        skillId: 'market_structure_price_action',
        skillName: 'Structure Specialist',
        specialistId: 'market_structure_engine',
        findings: ['Structure reflects an active uptrend regime.'],
      }),
    ]);

    // Put both findings under the same normalized topic key via distinct categories/paths
    const indPkt = makePacket({
      skillId: 'technical_indicator_engineering',
      skillName: 'Indicator Specialist',
      specialistId: 'indicator_engineering_engine',
      findings: ['Structure shows bullish continuation on swing highs.'],
    });
    const strPkt = makePacket({
      skillId: 'market_structure_price_action',
      skillName: 'Structure Specialist',
      specialistId: 'market_structure_engine',
      originatingSpecialistId: 'market_structure_engine',
      findings: ['Structure shows bullish continuation on higher highs.'],
    });
    const result = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([indPkt, strPkt]),
    });

    assert.equal(result.summary.supportedCount, 2);
    assert.equal(result.summary.independentAgreementCount, 1);
    assert.equal(result.summary.repeatedEvidenceCount, 0);
    // Ensure plain synthesis also behaves deterministically
    const rev = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([strPkt, indPkt]),
    });
    assert.deepEqual(
      result.supportedFindings.map((f) => f.statement),
      rev.supportedFindings.map((f) => f.statement)
    );
    assert.ok(synthesis.specialistPackets.length === 2);
  });

  it('does NOT count repeated shared evidence as independent confirmation', () => {
    const snapshot = makeSnapshot();
    const result = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'technical_indicator_engineering',
          skillName: 'Indicator Specialist',
          originatingSpecialistId: 'indicator_engineering_engine',
          isSharedEvidence: false,
          findings: ['RSI reading indicates elevated momentum.'],
        }),
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          originatingSpecialistId: 'indicator_engineering_engine',
          isSharedEvidence: true,
          findings: ['RSI reading mirrors the same elevated momentum.'],
        }),
      ]),
    });

    assert.equal(result.summary.independentAgreementCount, 0);
    assert.ok(result.summary.repeatedEvidenceCount >= 1);
    const rsiGroup = result.groups.find((g) => g.topicKey === 'indicator:rsi');
    assert.ok(rsiGroup);
    assert.equal(rsiGroup.independentSupportCount, 1);
  });

  it('flags directly contradictory directional findings as conflicting without hiding either side', () => {
    const snapshot = makeSnapshot();
    const result = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          findings: ['Structure is clearly bullish with higher highs.'],
        }),
        makePacket({
          skillId: 'technical_indicator_engineering',
          skillName: 'Indicator Specialist',
          findings: ['Trend momentum is bearish with selling pressure.'],
        }),
      ]),
    });

    assert.equal(result.summary.conflictingCount, 2);
    assert.equal(result.summary.supportedCount, 0);
    const prompt = formatCoordinatedEvidenceForPrompt(result);
    assert.match(prompt, /Conflicting findings/i);
    assert.doesNotMatch(prompt, /csf_\d+|ev_[a-f0-9]+/i);
  });

  it('keeps unsupported claims repeated by multiple specialists unsupported', () => {
    const snapshot = makeSnapshot();
    const result = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          sourceEvidence: [],
          findings: ['Unverified narrative suggests breakout soon.'],
        }),
        makePacket({
          skillId: 'strategy_research',
          skillName: 'Strategy Specialist',
          sourceEvidence: [],
          findings: ['Unverified narrative repeats breakout soon.'],
        }),
      ]),
    });

    assert.equal(result.summary.supportedCount, 0);
    assert.equal(result.summary.unsupportedCount, 2);
  });

  it('downgrades specialist findings with mismatched snapshot IDs and records incomplete coverage', () => {
    const snapshot = makeSnapshot();
    const result = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          findings: ['Completed candle close sits near the recent high.'],
        }),
        makePacket({
          skillId: 'volume_order_flow',
          skillName: 'Order Flow Specialist',
          executionState: 'unavailable',
          validationStatus: 'unavailable',
          missingInformation: ['Live order-book depth is unavailable.'],
          findings: [],
        }),
      ]),
      specialistSnapshotIds: {
        market_structure_price_action: 'ev_0000000000000000',
      },
      expectedSpecialists: [
        { specialistId: 'quantitative_math_engine', specialistName: 'Quant Math Specialist' },
      ],
    });

    assert.equal(result.summary.snapshotMismatchCount, 1);
    assert.equal(result.summary.supportedCount, 0);
    assert.ok(result.incompleteCoverage.length >= 2);
    assert.ok(result.unavailableEvidence.length >= 1);
    const prompt = formatCoordinatedEvidenceForPrompt(result);
    assert.match(prompt, /outdated chart state/i);
    assert.doesNotMatch(prompt, /ev_0000000000000000|csf_\d+/i);
  });

  it('prevents specialist majority agreement from overriding a deterministic claim contradiction', () => {
    const snapshot = makeSnapshot();
    const baseCoord = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          findings: ['Completed candle close is confirmed.'],
        }),
        makePacket({
          skillId: 'technical_indicator_engineering',
          skillName: 'Indicator Specialist',
          findings: ['Latest completed candle close aligns with trend.'],
        }),
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          findings: ['Completed candle close holds structure.'],
        }),
      ]),
    });
    assert.equal(baseCoord.summary.supportedCount, 3);

    const claimReport: ClaimVerificationReport = {
      ...verifyClaimsAgainstSnapshot('The latest completed close is 999999.', snapshot),
    };
    assert.ok(claimReport.claims.some((c) => c.status === 'contradicted_by_snapshot'));

    const reconciled = reconcileClaimReportWithCoordination(baseCoord, claimReport);
    assert.ok(reconciled.summary.contradictedCount >= 1);
    const candleGroup = reconciled.groups.find((g) => g.evidencePath?.startsWith('marketData.latestCompletedBar'));
    assert.ok(candleGroup);
    assert.equal(candleGroup.status, 'contradicted');
  });
});

describe('Batch 4.5D — Stale Evidence & Chart-Change Protection', () => {
  it('blocks delivery across all material chart changes (symbol, timeframe, bars, completed candle, indicator, freshness)', () => {
    const baseChart = makeChart();
    const baseBars = makeBars(60, true);
    const baseMeta = makeMeta();
    const baseSnap = makeSnapshot({ chart: baseChart, bars: baseBars, meta: baseMeta });
    const expected = createEvidenceTurnIdentity({
      requestId: 'req_1',
      conversationId: 'conv_1',
      iteration: 0,
      snapshot: baseSnap,
    });
    const auditedSummary: ClaimVerificationSummary = {
      audited: true,
      snapshotId: baseSnap.snapshotId,
      coverage: 'targeted_partial',
      inspectedCount: 1,
      supportedCount: 1,
      contradictedCount: 0,
      unsupportedCount: 0,
      suppressedSentenceCount: 0,
      skippedOutOfScopeSentenceCount: 0,
      truncatedClaims: false,
    };

    const cases: Array<{ label: string; next: ChartEvidenceSnapshot; expectedReason: string }> = [
      {
        label: 'symbol change',
        next: makeSnapshot({ chart: makeChart({ symbol: 'ETHUSDT' }), bars: baseBars, meta: baseMeta }),
        expectedReason: 'symbol_changed',
      },
      {
        label: 'timeframe change',
        next: makeSnapshot({
          chart: makeChart({ tf: '4h' }),
          bars: baseBars,
          meta: makeMeta({ resolution: '4h' }),
        }),
        expectedReason: 'timeframe_changed',
      },
      {
        label: 'new bars loaded',
        next: makeSnapshot({ chart: baseChart, bars: makeBars(61, true), meta: baseMeta }),
        expectedReason: 'bars_changed',
      },
      {
        label: 'completed candle change',
        next: makeSnapshot({ chart: baseChart, bars: makeBars(60, true, 500), meta: baseMeta }),
        expectedReason: 'completed_bar_changed',
      },
      {
        label: 'indicator change',
        next: makeSnapshot({
          chart: makeChart({
            indicators: [
              { uid: 'ind_rsi_14', id: 'rsi', name: 'RSI', period: 21, visible: true },
            ] as unknown as ChartConfig['indicators'],
          }),
          bars: baseBars,
          meta: baseMeta,
        }),
        expectedReason: 'indicators_changed',
      },
      {
        label: 'freshness/provenance change',
        next: makeSnapshot({
          chart: baseChart,
          bars: baseBars,
          meta: makeMeta({ status: 'DELAYED' }),
        }),
        expectedReason: 'freshness_or_provenance_changed',
      },
    ];

    for (const c of cases) {
      const gate = evaluateEvidenceFreshnessGate({
        expected,
        expectedSnapshot: baseSnap,
        currentConversationId: 'conv_1',
        latestRequestId: 'req_1',
        aborted: false,
        alreadyPublished: false,
        currentSnapshot: c.next,
        serverClaimVerification: auditedSummary,
      });
      assert.equal(gate.allowed, false, `${c.label} should be blocked`);
      assert.equal(gate.isStale, true, `${c.label} should be marked stale`);
      assert.equal(gate.suppressSilently, false, `${c.label} should explain clearly`);
      assert.ok(
        gate.reasons.includes(c.expectedReason as never),
        `${c.label} expected reason ${c.expectedReason}, got ${gate.reasons.join(',')}`
      );
      assert.ok(gate.userMessage && gate.userMessage.length > 0);
      assert.doesNotMatch(gate.userMessage, /ev_[a-f0-9]+|clm_\d+|csf_\d+|supported_by_snapshot/i);
    }
  });

  it('silently suppresses stale delivery on cancellation, duplicate completion, conversation switch, and superseded request', () => {
    const snap = makeSnapshot();
    const expected = createEvidenceTurnIdentity({
      requestId: 'req_old',
      conversationId: 'conv_a',
      iteration: 0,
      snapshot: snap,
    });
    const audited: ClaimVerificationSummary = {
      audited: true,
      snapshotId: snap.snapshotId,
      coverage: 'targeted_partial',
      inspectedCount: 1,
      supportedCount: 1,
      contradictedCount: 0,
      unsupportedCount: 0,
      suppressedSentenceCount: 0,
      skippedOutOfScopeSentenceCount: 0,
      truncatedClaims: false,
    };

    const aborted = evaluateEvidenceFreshnessGate({
      expected,
      expectedSnapshot: snap,
      currentConversationId: 'conv_a',
      latestRequestId: 'req_old',
      aborted: true,
      alreadyPublished: false,
      currentSnapshot: snap,
      serverClaimVerification: audited,
    });
    assert.equal(aborted.suppressSilently, true);
    assert.deepEqual(aborted.reasons, ['request_cancelled']);

    const dup = evaluateEvidenceFreshnessGate({
      expected,
      expectedSnapshot: snap,
      currentConversationId: 'conv_a',
      latestRequestId: 'req_old',
      aborted: false,
      alreadyPublished: true,
      currentSnapshot: snap,
      serverClaimVerification: audited,
    });
    assert.equal(dup.suppressSilently, true);
    assert.deepEqual(dup.reasons, ['duplicate_completion']);

    const switched = evaluateEvidenceFreshnessGate({
      expected,
      expectedSnapshot: snap,
      currentConversationId: 'conv_b',
      latestRequestId: 'req_old',
      aborted: false,
      alreadyPublished: false,
      currentSnapshot: snap,
      serverClaimVerification: audited,
    });
    assert.equal(switched.suppressSilently, true);
    assert.deepEqual(switched.reasons, ['conversation_switched']);

    const superseded = evaluateEvidenceFreshnessGate({
      expected,
      expectedSnapshot: snap,
      currentConversationId: 'conv_a',
      latestRequestId: 'req_new',
      aborted: false,
      alreadyPublished: false,
      currentSnapshot: snap,
      serverClaimVerification: audited,
    });
    assert.equal(superseded.suppressSilently, true);
    assert.deepEqual(superseded.reasons, ['request_superseded']);

    const tracker = createActiveRequestTracker();
    tracker.register('conv_a', 'req_1');
    assert.equal(tracker.isLatest('conv_a', 'req_1'), true);
    tracker.register('conv_a', 'req_2');
    assert.equal(tracker.isLatest('conv_a', 'req_1'), false);
    assert.equal(tracker.markPublished('req_2'), true);
    assert.equal(tracker.markPublished('req_2'), false);
  });
});

describe('Batch 4.5E — Conversational Grounding & Output Hygiene', () => {
  it('resolves natural follow-ups and flags chart changes since prior analysis', () => {
    const snapA = makeSnapshot({ chart: makeChart({ symbol: 'BTCUSDT', tf: '1h' }) });
    const snapB = makeSnapshot({ chart: makeChart({ symbol: 'ETHUSDT', tf: '4h' }) });
    const history = [
      { role: 'user' as const, text: 'Analyze the current BTCUSDT chart.' },
      { role: 'assistant' as const, text: 'BTCUSDT shows steady upward momentum.' },
    ];

    const kinds: Array<[string, string]> = [
      ['Why?', 'why'],
      ['Explain that.', 'explain_that'],
      ['What about the previous candle?', 'previous_candle'],
      ['Compare those levels.', 'compare_levels'],
      ['Does that change the analysis?', 'does_that_change'],
      ['What is the strongest evidence?', 'strongest_evidence'],
      ['What changed since the last analysis?', 'what_changed'],
    ];

    for (const [prompt, expectedKind] of kinds) {
      const res = detectAndResolveFollowUp({
        prompt,
        history,
        currentSnapshot: snapA,
        previousSnapshot: snapA,
      });
      assert.equal(res.kind, expectedKind, `prompt "${prompt}" expected ${expectedKind}`);
      assert.equal(res.detected, true);
      assert.equal(res.previousChartChanged, false);
    }

    const changed = detectAndResolveFollowUp({
      prompt: 'Does that change the analysis?',
      history,
      currentSnapshot: snapB,
      previousSnapshot: snapA,
    });
    assert.equal(changed.previousChartChanged, true);
    assert.ok(changed.changedDimensions.includes('symbol'));
    assert.ok(changed.userChangeNote && /changed/i.test(changed.userChangeNote));
    assert.doesNotMatch(changed.userChangeNote ?? '', /ev_[a-f0-9]+|clm_\d+/i);
  });

  it('asks minimal clarification ONLY when no prior context exists and does not block general educational questions', () => {
    const emptyClarify = detectAmbiguousReferenceNeedingClarification({
      prompt: 'Why?',
      history: [],
    });
    assert.equal(emptyClarify.needsClarification, true);
    assert.ok(emptyClarify.question);

    const withHistory = detectAmbiguousReferenceNeedingClarification({
      prompt: 'Why?',
      history: [{ role: 'assistant', text: 'The trend is losing momentum.' }],
    });
    assert.equal(withHistory.needsClarification, false);

    const edu = detectAndResolveFollowUp({
      prompt: 'What is RSI?',
      history: [],
      currentSnapshot: null,
    });
    assert.equal(edu.kind, 'general_educational');
    const contract = formatConversationalGroundingContract({
      followUp: edu,
      snapshot: null,
      hasUnverifiedProvenance: false,
      isPartialCoverage: false,
    });
    assert.match(contract, /without requiring live chart data/i);
  });

  it('scrubs leaked internal metadata from prose while preserving fenced code blocks verbatim', () => {
    const raw = [
      'Using ev_abcdef1234567890_b60 (clm_12, csf_3, req_abc_iter0) status supported_by_snapshot at marketData.latestCompletedBar.close and indicators[uid=ind_rsi_14].value.',
      '```ts',
      'const ref = "ev_abcdef1234567890";',
      '  const keepIndent = true;',
      '```',
    ].join('\n');

    const cleaned = sanitizeUserFacingMetadata(raw);
    assert.ok(cleaned.redactedTokenCount >= 5);
    assert.doesNotMatch(cleaned.text.split('```')[0] ?? '', /ev_abcdef|clm_12|csf_3|req_abc_iter0|supported_by_snapshot|marketData\.latestCompletedBar|indicators\[uid=/);
    assert.match(cleaned.text, /const ref = "ev_abcdef1234567890";/);
    assert.match(cleaned.text, /\n {2}const keepIndent = true;/);
  });
});

describe('Integrated Batch 4.5C–4.5E — End-to-End Orchestration & SSE', () => {
  it('1. Validated multi-specialist read-only analysis emits evidenceAuditPending and clean natural prose', async () => {
    const snap = makeSnapshot();
    const closeVal = snap.marketData.latestCompletedBar?.c ?? 0;
    let capturedSysPrompt = '';
    const handler = makeHandlerWithClient(
      makeTextStreamClient(
        `The latest completed close is ${closeVal.toFixed(2)}.`,
        (params) => {
          capturedSysPrompt = params.system_instruction ?? '';
        }
      )
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the current BTCUSDT chart and latest completed candle.',
          requestedModel: 'auto',
          history: [],
          chartContext: 'Symbol: BTCUSDT | TF: 1h',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const events = mock.events();
    const meta = events.find((e) => e.type === 'meta');
    const deltas = events.filter((e) => e.type === 'delta').map((e) => e.text ?? '').join('');
    const done = events.find((e) => e.type === 'done');

    assert.equal(meta?.evidenceAuditPending, true);
    assert.match(capturedSysPrompt, /Conversational Grounding Rules/i);
    assert.match(deltas, new RegExp(closeVal.toFixed(2)));
    assert.doesNotMatch(deltas, /ev_[a-f0-9]+|clm_\d+|csf_\d+|supported_by_snapshot/i);
    assert.equal(done?.claimVerification?.audited, true);
  });

  it('2. Scrubs accidental internal IDs/paths from server-audited prose', async () => {
    const snap = makeSnapshot();
    const closeVal = snap.marketData.latestCompletedBar?.c ?? 0;
    const handler = makeHandlerWithClient(
      makeTextStreamClient(
        `The latest completed close is ${closeVal.toFixed(2)} (ev_0123456789abcdef clm_4 supported_by_snapshot marketData.latestCompletedBar.close).`
      )
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the latest completed candle.',
          requestedModel: 'auto',
          history: [],
          chartContext: 'Symbol: BTCUSDT | TF: 1h',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const delta = mock.events().filter((e) => e.type === 'delta').map((e) => e.text ?? '').join('');
    assert.doesNotMatch(delta, /ev_0123456789abcdef|clm_4|supported_by_snapshot|marketData\.latestCompletedBar\.close/);
  });

  it('3. Withholds stale analysis when chart changes AFTER server verification BEFORE client delivery (zero extra Gemini calls)', async () => {
    let geminiCalls = 0;
    const chartA = makeChart({ symbol: 'BTCUSDT' });
    const barsA = makeBars(60, true);
    const snapA = makeSnapshot({ chart: chartA, bars: barsA });
    let liveChart = chartA;
    const closeVal = snapA.marketData.latestCompletedBar?.c ?? 0;

    const handler = makeHandlerWithClient(
      makeTextStreamClient(`The latest completed close is ${closeVal.toFixed(2)}.`, () => {
        geminiCalls++;
      })
    );

    const fetchFn: typeof fetch = async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}'));
      const mock = makeSseMockRes();
      await handler(
        { body: parsedBody, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as Request,
        mock.res
      );
      // Simulate user switching symbol right after server completes verification
      liveChart = makeChart({ symbol: 'ETHUSDT' });
      return new Response(mock.chunks.join(''), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const result = await runIterativeAiTurn({
      prompt: 'Analyze the latest completed candle.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_stale_e2e',
      requestId: 'req_stale_e2e',
      aMsgId: 'msg_stale_e2e',
      initialMemory: createEmptyConversationMemory('conv_stale_e2e', {
        symbol: 'BTCUSDT',
        tf: '1h',
      }),
      autoApply: false,
      maxIterations: 2,
      signal: new AbortController().signal,
      fetchFn,
      buildQuantPayload: () => ({
        report: {},
        telemetry: 'Symbol: BTCUSDT | TF: 1h',
        chartEvidenceSnapshot: makeSnapshot({ chart: liveChart, bars: barsA }),
      }),
      getChart: () => liveChart,
      getBars: () => barsA,
      getOverlays: () => ({ showVP: true, showSessions: false, showDrawings: true }),
      getCurrentEvidenceSnapshot: () => makeSnapshot({ chart: liveChart, bars: barsA }),
      runActionBatch: () => null,
    });

    assert.equal(geminiCalls, 1, 'Must NOT trigger an automatic retry Gemini call');
    assert.equal(result.staleResponse?.suppressed, true);
    assert.ok(result.staleResponse?.reasons.includes('symbol_changed'));
    assert.doesNotMatch(result.accumulatedText, new RegExp(closeVal.toFixed(2)));
    assert.match(result.accumulatedText, /chart changed/i);
  });

  it('4. Silently discards older request finishing after newer request in the same conversation', async () => {
    const snap = makeSnapshot();
    const closeVal = snap.marketData.latestCompletedBar?.c ?? 0;
    const tracker = createActiveRequestTracker();
    tracker.register('conv_race', 'req_1');
    const handler = makeHandlerWithClient(
      makeTextStreamClient(`The latest completed close is ${closeVal.toFixed(2)}.`)
    );

    const fetchFn: typeof fetch = async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}'));
      const mock = makeSseMockRes();
      await handler(
        { body: parsedBody, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as Request,
        mock.res
      );
      // Newer request supersedes req_1 before delivery
      tracker.register('conv_race', 'req_2');
      return new Response(mock.chunks.join(''), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const result = await runIterativeAiTurn({
      prompt: 'Analyze the latest completed candle.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_race',
      requestId: 'req_1',
      aMsgId: 'msg_1',
      initialMemory: createEmptyConversationMemory('conv_race', { symbol: 'BTCUSDT', tf: '1h' }),
      autoApply: false,
      maxIterations: 1,
      signal: new AbortController().signal,
      fetchFn,
      buildQuantPayload: () => ({
        report: {},
        telemetry: 'Symbol: BTCUSDT | TF: 1h',
        chartEvidenceSnapshot: snap,
      }),
      getChart: () => makeChart(),
      getBars: () => makeBars(60, true),
      getOverlays: () => ({ showVP: true, showSessions: false, showDrawings: true }),
      getCurrentEvidenceSnapshot: () => snap,
      getActiveConversationId: () => 'conv_race',
      isRequestSuperseded: () => !tracker.isLatest('conv_race', 'req_1'),
      hasAlreadyPublished: () => tracker.hasPublished('req_1'),
      markRequestPublished: () => {
        tracker.markPublished('req_1');
      },
      runActionBatch: () => null,
    });

    assert.equal(result.staleResponse?.suppressed, true);
    assert.deepEqual(result.staleResponse?.reasons, ['request_superseded']);
    assert.equal(result.accumulatedText, '');
  });

  it('5. Silently discards delivery when conversation switched during generation', async () => {
    const snap = makeSnapshot();
    const closeVal = snap.marketData.latestCompletedBar?.c ?? 0;
    let activeConv = 'conv_1';
    const handler = makeHandlerWithClient(
      makeTextStreamClient(`The latest completed close is ${closeVal.toFixed(2)}.`)
    );

    const fetchFn: typeof fetch = async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}'));
      const mock = makeSseMockRes();
      await handler(
        { body: parsedBody, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as Request,
        mock.res
      );
      activeConv = 'conv_2';
      return new Response(mock.chunks.join(''), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const result = await runIterativeAiTurn({
      prompt: 'Analyze the latest completed candle.',
      requestedModel: 'auto',
      history: [],
      conversationId: 'conv_1',
      requestId: 'req_sw',
      aMsgId: 'msg_sw',
      initialMemory: createEmptyConversationMemory('conv_1', { symbol: 'BTCUSDT', tf: '1h' }),
      autoApply: false,
      maxIterations: 1,
      signal: new AbortController().signal,
      fetchFn,
      buildQuantPayload: () => ({
        report: {},
        telemetry: 'Symbol: BTCUSDT | TF: 1h',
        chartEvidenceSnapshot: snap,
      }),
      getChart: () => makeChart(),
      getBars: () => makeBars(60, true),
      getOverlays: () => ({ showVP: true, showSessions: false, showDrawings: true }),
      getCurrentEvidenceSnapshot: () => snap,
      getActiveConversationId: () => activeConv,
      runActionBatch: () => null,
    });

    assert.equal(result.staleResponse?.suppressed, true);
    assert.deepEqual(result.staleResponse?.reasons, ['conversation_switched']);
    assert.equal(result.accumulatedText, '');
  });

  it('6. Preserves evidence verification safeguards across model failover (Hydrogen -> Helium -> Flash Latest)', async () => {
    const snap = makeSnapshot();
    const modelsTried: string[] = [];
    const fakeClient: GeminiInteractionsClientLike = {
      interactions: {
        async create(params) {
          modelsTried.push(params.model);
          if (params.model === 'gemini-4-hydrogen') {
            throw Object.assign(new Error('503 Service Unavailable'), { status: 503 });
          }
          async function* gen() {
            yield {
              event_type: 'step.delta',
              delta: { type: 'text', text: 'The latest completed close is 999999.00.' },
            };
            yield { event_type: 'interaction.complete' };
          }
          return gen();
        },
      },
    };
    const handler = makeHandlerWithClient(fakeClient);
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the latest completed candle.',
          requestedModel: 'gemini-4-hydrogen',
          history: [],
          chartContext: 'Symbol: BTCUSDT | TF: 1h',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const events = mock.events();
    const done = events.find((e) => e.type === 'done');
    const delta = events.filter((e) => e.type === 'delta').map((e) => e.text ?? '').join('');
    assert.ok(modelsTried.length >= 2);
    assert.equal(done?.claimVerification?.audited, true);
    assert.equal(done?.claimVerification?.contradictedCount, 1);
    assert.doesNotMatch(delta, /999999/);
  });

  it('7. Withholds full response when verification hits truncation bounds', async () => {
    const snap = makeSnapshot();
    const sentence = 'The latest completed close is 12345.';
    const longText = Array.from(
      { length: CLAIM_VERIFIER_LIMITS.maxSentences + 4 },
      () => sentence
    ).join(' ');
    const handler = makeHandlerWithClient(makeTextStreamClient(longText));
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the latest completed candle.',
          requestedModel: 'auto',
          history: [],
          chartContext: 'Symbol: BTCUSDT | TF: 1h',
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const events = mock.events();
    const done = events.find((e) => e.type === 'done');
    const delta = events.filter((e) => e.type === 'delta').map((e) => e.text ?? '').join('');
    assert.equal(done?.claimVerification?.truncatedClaims, true);
    assert.match(delta, /exceeded the verification limits/i);
    assert.doesNotMatch(delta, /12345/);
  });

  it('8. General educational question succeeds even when no chart evidence snapshot is available', async () => {
    const handler = makeHandlerWithClient(
      makeTextStreamClient('RSI is a momentum oscillator ranging from 0 to 100.')
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'What is RSI?',
          requestedModel: 'auto',
          history: [],
          chartContext: '',
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    const events = mock.events();
    const delta = events.filter((e) => e.type === 'delta').map((e) => e.text ?? '').join('');
    const done = events.find((e) => e.type === 'done');
    assert.match(delta, /momentum oscillator/i);
    assert.equal(done?.claimVerification?.audited, false);
  });
});
