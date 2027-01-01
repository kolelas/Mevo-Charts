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
  createBoundedSnapshotCache,
  detectAmbiguousReferenceNeedingClarification,
  detectAndResolveFollowUp,
  recordAcceptedTurnSnapshot,
  sanitizeUserFacingMetadata,
} from '../src/engine/ai/conversationalGrounding.ts';
import { createEmptyConversationMemory } from '../src/engine/ai/conversationMemory.ts';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator.ts';
import type {
  SpecialistCollaborationPacket,
  SpecialistExecutionState,
  SpecialistValidationStatus,
  StructuredEvidenceSynthesis,
} from '../src/engine/ai/skills/types.ts';
import {
  coordinateSpecialistEvidence,
  formatCoordinatedEvidenceForPrompt,
  isPacketCompleted,
  reconcileClaimReportWithCoordination,
} from '../src/engine/ai/specialistEvidenceCoordinator.ts';
import {
  createActiveRequestTracker,
  createEvidenceTurnIdentity,
  evaluateEvidenceFreshnessGate,
  type SnapshotDiffDimension,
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
  isReplayActive?: boolean;
}): ChartEvidenceSnapshot {
  return buildChartEvidenceSnapshot({
    chart: opts?.chart ?? makeChart(),
    bars: opts?.bars ?? makeBars(60, true),
    meta: opts?.meta ?? makeMeta(),
    overlays: opts?.overlays ?? { showVP: true, showSessions: false, showDrawings: true },
    nowMs: opts?.nowMs ?? BASE_TIME + 59 * HOUR_MS + 5_000,
    isReplayActive: opts?.isReplayActive,
  });
}

function makePacket(overrides: Partial<SpecialistCollaborationPacket>): SpecialistCollaborationPacket {
  return {
    skillId: 'technical_indicator_engineering',
    skillName: 'Indicator Specialist',
    skillVersion: '1.0',
    analysisPerformed: 'Deterministic analysis',
    sourceEvidence: ['Active feed BTCUSDT (1h, provider=unknown)'],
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
  intent?: string;
  toolMode?: string;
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

function makeAuditedSummary(snapshotId: string): ClaimVerificationSummary {
  return {
    audited: true,
    snapshotId,
    coverage: 'targeted_partial',
    inspectedCount: 1,
    supportedCount: 1,
    contradictedCount: 0,
    unsupportedCount: 0,
    suppressedSentenceCount: 0,
    skippedOutOfScopeSentenceCount: 0,
    truncatedClaims: false,
  };
}

describe('Correction A — Specialist Evidence Integrity', () => {
  it('NEVER marks findings supported from generic feed metadata, RAG hits, or missing claim-specific values', () => {
    const snapshot = makeSnapshot();
    const result = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          sourceEvidence: ['Active feed BTCUSDT (1h, provider=unknown)'],
          findings: ['Momentum feels strong heading into the close.'],
        }),
        makePacket({
          skillId: 'technical_indicator_engineering',
          skillName: 'Indicator Specialist',
          sourceEvidence: ['RSI Oscillator Guide (Murphy Textbook)', 'Active feed BTCUSDT (1h)'],
          findings: ['RSI is elevated and could reverse soon.'],
        }),
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          sourceEvidence: ['Active feed BTCUSDT (1h, provider=Binance)'],
          findings: ['A bullish BOS is imminent above swing resistance.'],
        }),
        makePacket({
          skillId: 'quantitative_mathematics',
          skillName: 'Quant Math Specialist',
          sourceEvidence: ['Active feed BTCUSDT (1h)'],
          findings: ['Returns show statistically significant momentum (p-value = 0.01).'],
        }),
      ]),
    });

    assert.equal(result.summary.supportedCount, 0);
    assert.equal(result.summary.unsupportedCount, 4);
    assert.ok(result.unsupportedFindings.every((f) => f.evidenceBinding === 'none'));
  });

  it('supports findings with valid explicit claim-specific references or exact snapshot values, and rejects tampered references', () => {
    const snapshot = makeSnapshot();
    const close = snapshot.marketData.latestCompletedBar?.c ?? 0;
    const prevClose = snapshot.marketData.priorCompletedBar?.c ?? 0;
    const stmtExplicit = 'Latest completed candle closed at the observed reference price.';
    const stmtMatched = `The latest completed candle closed at ${close.toFixed(2)}.`;
    const stmtPrevMatched = `The prior completed candle closed at ${prevClose.toFixed(2)}.`;
    const stmtBadRef = 'Unverified custom metric assertion.';

    const result = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          specialistId: 'chart_intelligence_engine',
          findings: [stmtExplicit, stmtMatched],
        }),
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          specialistId: 'market_structure_engine',
          findings: [stmtPrevMatched, stmtBadRef],
        }),
      ]),
      evidenceReferences: [
        {
          findingText: stmtExplicit,
          originatingSpecialistId: 'chart_intelligence_engine',
          evidenceCategory: 'candle',
          snapshotPath: 'marketData.latestCompletedBar.c',
          observedValue: close,
          snapshotId: snapshot.snapshotId,
        },
        {
          findingText: stmtBadRef,
          originatingSpecialistId: 'market_structure_engine',
          evidenceCategory: 'candle',
          snapshotPath: 'marketData.__proto__.polluted',
          observedValue: 1,
          snapshotId: snapshot.snapshotId,
        },
      ],
    });

    assert.equal(result.summary.supportedCount, 3);
    assert.equal(result.summary.unsupportedCount, 1);
    assert.equal(
      result.supportedFindings.find((f) => f.statement === stmtExplicit)?.evidenceBinding,
      'explicit_reference'
    );
    assert.equal(
      result.supportedFindings.find((f) => f.statement === stmtMatched)?.evidenceBinding,
      'snapshot_matched'
    );
    assert.equal(result.unsupportedFindings[0]?.statement, stmtBadRef);
  });

  it('recognizes independent agreement across distinct evidence paths and deduplicates shared evidence', () => {
    const snapshot = makeSnapshot();
    const close = snapshot.marketData.latestCompletedBar?.c ?? 0;
    const high = snapshot.marketData.latestCompletedBar?.h ?? 0;
    const stmt1 = `Latest completed candle closed at ${close.toFixed(2)}.`;
    const stmt2 = `Latest completed candle reached high ${high.toFixed(2)}.`;

    // Two distinct evidence paths on same topic (candle) -> independent agreement
    const indep = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          specialistId: 'chart_intelligence_engine',
          findings: [stmt1],
        }),
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          specialistId: 'market_structure_engine',
          findings: [stmt2],
        }),
      ]),
      evidenceReferences: [
        {
          findingText: stmt1,
          originatingSpecialistId: 'chart_intelligence_engine',
          evidenceCategory: 'candle',
          snapshotPath: 'marketData.latestCompletedBar.c',
          observedValue: close,
          snapshotId: snapshot.snapshotId,
        },
        {
          findingText: stmt2,
          originatingSpecialistId: 'market_structure_engine',
          evidenceCategory: 'candle',
          snapshotPath: 'marketData.latestCompletedBar.h',
          observedValue: high,
          snapshotId: snapshot.snapshotId,
        },
      ],
    });
    assert.equal(indep.summary.supportedCount, 2);

    // Same originating specialist & shared evidence -> NOT independent confirmation
    const shared = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          originatingSpecialistId: 'chart_intelligence_engine',
          isSharedEvidence: false,
          findings: [stmt1],
        }),
        makePacket({
          skillId: 'technical_indicator_engineering',
          skillName: 'Indicator Specialist',
          originatingSpecialistId: 'chart_intelligence_engine',
          isSharedEvidence: true,
          findings: [stmt1],
        }),
      ]),
    });
    assert.equal(shared.summary.independentAgreementCount, 0);
    assert.ok(shared.summary.repeatedEvidenceCount >= 1);
  });

  it('strictly rejects non-completed, partial, awaiting_input, insufficient_data, executing, failed, challenged, and unavailable packets', () => {
    const snapshot = makeSnapshot();
    const close = snapshot.marketData.latestCompletedBar?.c ?? 0;

    const badStates: Array<{
      exec: SpecialistExecutionState;
      val: SpecialistValidationStatus;
      bucket: 'incomplete' | 'unavailable' | 'unsupported';
    }> = [
      { exec: 'partial', val: 'partial', bucket: 'incomplete' },
      { exec: 'partially_completed', val: 'partial', bucket: 'incomplete' },
      { exec: 'awaiting_input', val: 'insufficient_data', bucket: 'incomplete' },
      { exec: 'insufficient_data', val: 'insufficient_data', bucket: 'incomplete' },
      { exec: 'configured_not_executed', val: 'not_executed', bucket: 'incomplete' },
      { exec: 'executing', val: 'partial', bucket: 'incomplete' },
      { exec: 'failed', val: 'not_executed', bucket: 'incomplete' },
      { exec: 'challenged', val: 'challenged', bucket: 'unsupported' },
      { exec: 'unavailable', val: 'unavailable', bucket: 'unavailable' },
    ];

    for (const s of badStates) {
      const pkt = makePacket({
        executionState: s.exec,
        validationStatus: s.val,
        findings: [`Latest completed candle closed at ${close.toFixed(2)}.`],
      });
      assert.equal(isPacketCompleted(pkt), false, `${s.exec}/${s.val} must NOT be completed`);
      const res = coordinateSpecialistEvidence({ snapshot, synthesis: makeSynthesis([pkt]) });
      assert.equal(res.summary.supportedCount, 0, `${s.exec}/${s.val} must NOT produce supported`);
      if (s.bucket === 'unavailable') {
        assert.ok(res.unavailableEvidence.length >= 1);
      } else {
        assert.ok(res.incompleteCoverage.length >= 1);
      }
    }
  });

  it('reconciles claim verification precisely without downgrading unrelated findings sharing a root path', () => {
    const snapshot = makeSnapshot();
    const close = snapshot.marketData.latestCompletedBar?.c ?? 0;
    const prevLow = snapshot.marketData.priorCompletedBar?.l ?? 0;
    const coord = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          findings: [`Latest completed candle closed at ${close.toFixed(2)}.`],
        }),
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          findings: [`Prior completed candle low printed at ${prevLow.toFixed(2)}.`],
        }),
      ]),
    });
    assert.equal(coord.summary.supportedCount, 2);

    const claimReport: ClaimVerificationReport = verifyClaimsAgainstSnapshot(
      'The latest completed close is 999999.',
      snapshot
    );
    const reconciled = reconcileClaimReportWithCoordination(coord, claimReport);
    assert.ok(reconciled.summary.contradictedCount >= 1);
    assert.ok(
      reconciled.supportedFindings.some((f) => f.statement.includes(prevLow.toFixed(2))),
      'Unrelated prior-candle low finding must stay supported'
    );
  });

  it('keeps opposing directional findings conflicting and unsupported repetitions unsupported', () => {
    const snapshot = makeSnapshot();
    const conflictRes = coordinateSpecialistEvidence({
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
    assert.equal(conflictRes.summary.conflictingCount, 2);
    assert.equal(conflictRes.summary.supportedCount, 0);
  });

  it('enforces exact OHLC field binding, directional HTF confluence, strict explicit references, and multi-number completeness', () => {
    const baseSnap = makeSnapshot();
    const lcb = baseSnap.marketData.latestCompletedBar;
    const pcb = baseSnap.marketData.priorCompletedBar;
    assert.ok(lcb && pcb);
    assert.notEqual(lcb.c, lcb.h);

    const makeVerifiedHtfSnap = (
      status: string | null,
      timeframe: ChartEvidenceSnapshot['structure']['higherTimeframeConfluence']['timeframe'] = '4h'
    ): ChartEvidenceSnapshot => ({
      ...baseSnap,
      structure: {
        ...baseSnap.structure,
        higherTimeframeConfluence: {
          ...baseSnap.structure.higherTimeframeConfluence,
          verified: true,
          status,
          timeframe,
        },
      },
    });

    // 1. Close-price claim CANNOT be supported by matching high when close differs
    const closeUsesHigh = coordinateSpecialistEvidence({
      snapshot: baseSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          findings: [`Latest completed candle closed at ${lcb.h.toFixed(2)}.`],
        }),
      ]),
    });
    assert.equal(closeUsesHigh.summary.supportedCount, 0);
    assert.equal(closeUsesHigh.summary.unsupportedCount, 1);

    // 2. High claim CANNOT be supported by matching close when high differs
    const highUsesClose = coordinateSpecialistEvidence({
      snapshot: baseSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          findings: [`Latest completed candle high was ${lcb.c.toFixed(2)}.`],
        }),
      ]),
    });
    assert.equal(highUsesClose.summary.supportedCount, 0);
    assert.equal(highUsesClose.summary.unsupportedCount, 1);

    // 3. Bearish HTF claim CANNOT be supported when verified HTF status is bullish
    const bullHtfSnap = makeVerifiedHtfSnap('ALIGNED (BULLISH_TREND matches higher-TF BULLISH_TREND)', '4h');
    const bearOnBullHtf = coordinateSpecialistEvidence({
      snapshot: bullHtfSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          findings: ['4h HTF structure is bearish.'],
        }),
      ]),
    });
    assert.equal(bearOnBullHtf.summary.supportedCount, 0);
    assert.equal(bearOnBullHtf.summary.unsupportedCount, 1);
    assert.equal(bearOnBullHtf.unsupportedFindings[0]?.evidenceCategory, 'htf');

    // 4. Bullish HTF claim CANNOT be supported when verified HTF status is bearish
    const bearHtfSnap = makeVerifiedHtfSnap('DIVERGENT (Chart=BULLISH_TREND vs Higher-TF=BEARISH_TREND)', '4h');
    const bullOnBearHtf = coordinateSpecialistEvidence({
      snapshot: bearHtfSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          findings: ['4h HTF structure is bullish.'],
        }),
      ]),
    });
    assert.equal(bullOnBearHtf.summary.supportedCount, 0);
    assert.equal(bullOnBearHtf.summary.unsupportedCount, 1);
    assert.equal(bullOnBearHtf.unsupportedFindings[0]?.evidenceCategory, 'htf');

    // 5. Verified timeframe with missing or ambiguous directional status CANNOT support directional claims
    const missingHtfStatusSnap = makeVerifiedHtfSnap(null, '4h');
    const ambiguousHtfSnap = makeVerifiedHtfSnap(
      'DIVERGENT (Chart=BULLISH_TREND vs Higher-TF=CONSOLIDATION)',
      '4h'
    );
    for (const s of [missingHtfStatusSnap, ambiguousHtfSnap]) {
      const r = coordinateSpecialistEvidence({
        snapshot: s,
        synthesis: makeSynthesis([
          makePacket({
            skillId: 'market_structure_price_action',
            skillName: 'Structure Specialist',
            findings: ['4h HTF trend is bullish.'],
          }),
        ]),
      });
      assert.equal(r.summary.supportedCount, 0);
      assert.equal(r.summary.unsupportedCount, 1);
    }

    // 6. Explicit evidence reference with mismatched category is rejected
    const catMismatchStmt = 'Latest completed candle closed at the observed close.';
    const catMismatch = coordinateSpecialistEvidence({
      snapshot: baseSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          specialistId: 'chart_intelligence_engine',
          findings: [catMismatchStmt],
        }),
      ]),
      evidenceReferences: [
        {
          findingText: catMismatchStmt,
          originatingSpecialistId: 'chart_intelligence_engine',
          evidenceCategory: 'indicator', // wrong category
          snapshotPath: 'marketData.latestCompletedBar.c',
          observedValue: lcb.c,
          snapshotId: baseSnap.snapshotId,
        },
      ],
    });
    assert.equal(catMismatch.summary.supportedCount, 0);
    assert.equal(catMismatch.summary.unsupportedCount, 1);

    // 7. Explicit reference pointing to wrong snapshot OHLC field is rejected
    const wrongFieldStmt = 'Latest completed candle closed at the observed level.';
    const wrongField = coordinateSpecialistEvidence({
      snapshot: baseSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          specialistId: 'chart_intelligence_engine',
          findings: [wrongFieldStmt],
        }),
      ]),
      evidenceReferences: [
        {
          findingText: wrongFieldStmt,
          originatingSpecialistId: 'chart_intelligence_engine',
          evidenceCategory: 'candle',
          snapshotPath: 'marketData.latestCompletedBar.h', // wrong OHLC field for close claim
          observedValue: lcb.h,
          snapshotId: baseSnap.snapshotId,
        },
      ],
    });
    assert.equal(wrongField.summary.supportedCount, 0);
    assert.equal(wrongField.summary.unsupportedCount, 1);

    // 8. Reference with missing or incorrect observedValue CANNOT support a numeric assertion
    const numStmt = `Latest completed candle closed at ${lcb.c.toFixed(2)}.`;
    const wrongValStmt = `Latest completed candle closed at ${(lcb.c + 500).toFixed(2)}.`;
    const missingObserved = coordinateSpecialistEvidence({
      snapshot: baseSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          specialistId: 'chart_intelligence_engine',
          findings: [wrongValStmt],
        }),
      ]),
      evidenceReferences: [
        {
          findingText: wrongValStmt,
          originatingSpecialistId: 'chart_intelligence_engine',
          evidenceCategory: 'candle',
          snapshotPath: 'marketData.latestCompletedBar.c',
          // observedValue omitted deliberately
          snapshotId: baseSnap.snapshotId,
        },
      ],
    });
    assert.equal(missingObserved.summary.supportedCount, 0);

    const wrongObserved = coordinateSpecialistEvidence({
      snapshot: baseSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          specialistId: 'chart_intelligence_engine',
          findings: [wrongValStmt],
        }),
      ]),
      evidenceReferences: [
        {
          findingText: wrongValStmt,
          originatingSpecialistId: 'chart_intelligence_engine',
          evidenceCategory: 'candle',
          snapshotPath: 'marketData.latestCompletedBar.c',
          observedValue: lcb.c, // matches snapshot, NOT the claim's asserted price
          snapshotId: baseSnap.snapshotId,
        },
      ],
    });
    assert.equal(wrongObserved.summary.supportedCount, 0);

    // 9. Multiple numeric assertions are NOT supported merely because one number matches
    const multiNumCandle = coordinateSpecialistEvidence({
      snapshot: baseSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          specialistId: 'chart_intelligence_engine',
          findings: [
            `Latest completed candle closed at ${lcb.c.toFixed(2)} and opened at 99999.00.`,
            `Latest completed candle closed at ${lcb.c.toFixed(2)} and spiked to 99999.00.`,
          ],
        }),
      ]),
    });
    assert.equal(multiNumCandle.summary.supportedCount, 0);
    assert.equal(multiNumCandle.summary.unsupportedCount, 2);

    // 10. Existing legitimate positive matches continue to pass (OHLC exact, prior candle, directional HTF, explicit numeric ref)
    const positives = coordinateSpecialistEvidence({
      snapshot: bullHtfSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          specialistId: 'chart_intelligence_engine',
          findings: [
            numStmt,
            `Latest completed candle opened at ${lcb.o.toFixed(2)} and closed at ${lcb.c.toFixed(2)}.`,
            `Prior completed candle low printed at ${pcb.l.toFixed(2)}.`,
          ],
        }),
        makePacket({
          skillId: 'market_structure_price_action',
          skillName: 'Structure Specialist',
          specialistId: 'market_structure_engine',
          findings: ['4h HTF structure is bullish.'],
        }),
      ]),
      evidenceReferences: [
        {
          findingText: numStmt,
          originatingSpecialistId: 'chart_intelligence_engine',
          evidenceCategory: 'candle',
          snapshotPath: 'marketData.latestCompletedBar.c',
          observedValue: lcb.c,
          snapshotId: bullHtfSnap.snapshotId,
        },
      ],
    });
    assert.equal(positives.summary.supportedCount, 4);
    assert.equal(positives.summary.unsupportedCount, 0);
    assert.equal(
      positives.supportedFindings.find((f) => f.statement === numStmt)?.evidenceBinding,
      'explicit_reference'
    );
  });

  it('enforces compound HTF direction+alignment predicates without conflating trend, confluence, or availability', () => {
    const baseSnap = makeSnapshot();
    const withHtf = (
      status: string | null,
      timeframe: ChartEvidenceSnapshot['structure']['higherTimeframeConfluence']['timeframe'] = '4h',
      verified = true
    ): ChartEvidenceSnapshot => ({
      ...baseSnap,
      structure: {
        ...baseSnap.structure,
        higherTimeframeConfluence: {
          ...baseSnap.structure.higherTimeframeConfluence,
          verified,
          status,
          timeframe,
        },
      },
    });

    const runHtf = (snapshot: ChartEvidenceSnapshot, statement: string) =>
      coordinateSpecialistEvidence({
        snapshot,
        synthesis: makeSynthesis([
          makePacket({
            skillId: 'market_structure_price_action',
            skillName: 'Structure Specialist',
            specialistId: 'market_structure_engine',
            findings: [statement],
          }),
        ]),
      });

    // 1. Bullish HTF direction with DIVERGENT alignment CANNOT support bullish HTF confluence
    const divBullSnap = withHtf('DIVERGENT (Chart=BEARISH_TREND vs Higher-TF=BULLISH_TREND)', '4h');
    const c1 = runHtf(divBullSnap, '4h HTF bullish confluence.');
    assert.equal(c1.summary.supportedCount, 0);
    assert.equal(c1.summary.unsupportedCount, 1);

    // 2. Bearish HTF direction with DIVERGENT alignment CANNOT support bearish HTF confluence
    const divBearSnap = withHtf('DIVERGENT (Chart=BULLISH_TREND vs Higher-TF=BEARISH_TREND)', '4h');
    const c2 = runHtf(divBearSnap, '4h HTF bearish confluence.');
    assert.equal(c2.summary.supportedCount, 0);
    assert.equal(c2.summary.unsupportedCount, 1);

    // 3. Aligned bullish HTF confluence IS supported
    const alignedBullSnap = withHtf('ALIGNED (BULLISH_TREND matches higher-TF BULLISH_TREND)', '4h');
    const c3 = runHtf(alignedBullSnap, '4h HTF bullish confluence.');
    assert.equal(c3.summary.supportedCount, 1);
    assert.equal(c3.summary.unsupportedCount, 0);

    // 4. Aligned bearish HTF confluence IS supported
    const alignedBearSnap = withHtf('ALIGNED (BEARISH_TREND matches higher-TF BEARISH_TREND)', '4h');
    const c4 = runHtf(alignedBearSnap, '4h HTF bearish confluence.');
    assert.equal(c4.summary.supportedCount, 1);
    assert.equal(c4.summary.unsupportedCount, 0);

    // 5. Directional-only HTF trend vs alignment/confluence semantics are distinct on the same divergent snapshot
    const c5Trend = runHtf(divBullSnap, '4h HTF trend is bullish.');
    assert.equal(c5Trend.summary.supportedCount, 1);
    assert.equal(c5Trend.summary.unsupportedCount, 0);
    const c5Confluence = runHtf(divBullSnap, '4h HTF bullish confluence.');
    assert.equal(c5Confluence.summary.supportedCount, 0);
    assert.equal(c5Confluence.summary.unsupportedCount, 1);

    // 6. Missing or ambiguous alignment CANNOT support HTF confluence claims (nor conflicting timeframe)
    const missingAlignSnap = withHtf('Higher-TF=BULLISH_TREND', '4h');
    const ambiguousAlignSnap = withHtf('ALIGNED and DIVERGENT Higher-TF=BULLISH_TREND', '4h');
    const c6a = runHtf(missingAlignSnap, '4h HTF bullish confluence.');
    const c6b = runHtf(ambiguousAlignSnap, '4h HTF bullish confluence.');
    const c6c = runHtf(alignedBullSnap, '1d HTF bullish confluence.');
    assert.equal(c6a.summary.supportedCount, 0);
    assert.equal(c6b.summary.supportedCount, 0);
    assert.equal(c6c.summary.supportedCount, 0);
  });

  it('enforces strict per-category explicit evidence-reference semantic validation and positive controls', () => {
    const baseSnap = makeSnapshot({
      chart: makeChart({
        indicators: [
          { uid: 'ind_rsi_14', id: 'rsi', name: 'RSI', period: 14, visible: true },
          { uid: 'ind_ema_20', id: 'ema', name: 'EMA', period: 20, visible: true },
        ] as unknown as ChartConfig['indicators'],
      }),
    });

    const rsiValue = 54.2;
    const rsiPrior = 49.8;
    const emaValue = 64_950;
    const bosLevel = 65_100;
    const pocValue = 64_880;
    const lcbClose = baseSnap.marketData.latestCompletedBar?.c ?? 65_000;

    const snap: ChartEvidenceSnapshot = {
      ...baseSnap,
      indicators: [
        {
          uid: 'ind_rsi_14',
          id: 'rsi',
          name: 'RSI',
          kind: 'builtin',
          overlay: false,
          period: 14,
          parameters: { period: 14 },
          visible: true,
          status: 'valid',
          barIndex: 58,
          barTimestamp: BASE_TIME + 58 * HOUR_MS,
          isFromCompletedBar: true,
          value: rsiValue,
          priorValue: rsiPrior,
          formingBarValue: 55.0,
          outputs: { value: rsiValue },
        },
        {
          uid: 'ind_ema_20',
          id: 'ema',
          name: 'EMA',
          kind: 'builtin',
          overlay: true,
          period: 20,
          parameters: { period: 20 },
          visible: true,
          status: 'valid',
          barIndex: 58,
          barTimestamp: BASE_TIME + 58 * HOUR_MS,
          isFromCompletedBar: true,
          value: emaValue,
          priorValue: 64_890,
          formingBarValue: 64_970,
          outputs: { value: emaValue },
        },
      ],
      orderFlow: {
        ...baseSnap.orderFlow,
        cvdAvailable: true,
        takerVolumeVerified: true,
        cvd: 120.5,
        volumeProfileAvailable: true,
        volumeProfile: {
          poc: pocValue,
          vah: 65_300,
          val: 64_400,
          totalVolume: 10_000,
          distributionMethod: 'range-weighted',
        },
      },
      marketData: {
        ...baseSnap.marketData,
        barCount: 60,
        duplicateTimestamps: 0,
        missingBars: 2,
        gapIntervalCount: 2,
      },
      dataQuality: {
        ...baseSnap.dataQuality,
        duplicateTimestamps: 0,
        missingBarsDetected: 2,
      },
      structure: {
        ...baseSnap.structure,
        regime: 'BULLISH_TREND',
        confirmedEvents: [
          {
            index: 58,
            t: BASE_TIME + 58 * HOUR_MS,
            type: 'BOS',
            direction: 'BULLISH',
            level: bosLevel,
            brokenSwingIndex: 52,
            evidence: 'Closed above swing high',
          },
        ],
      },
    };

    const runRef = (
      statement: string,
      skillId: SpecialistCollaborationPacket['skillId'],
      specialistId: NonNullable<SpecialistCollaborationPacket['specialistId']>,
      ref: {
        evidenceCategory: CoordinatedRefCategory;
        snapshotPath: string;
        observedValue?: string | number | boolean | null;
      }
    ) =>
      coordinateSpecialistEvidence({
        snapshot: snap,
        synthesis: makeSynthesis([
          makePacket({
            skillId,
            skillName: 'Test Specialist',
            specialistId,
            findings: [statement],
          }),
        ]),
        evidenceReferences: [
          {
            findingText: statement,
            originatingSpecialistId: specialistId,
            evidenceCategory: ref.evidenceCategory,
            snapshotPath: ref.snapshotPath,
            observedValue: ref.observedValue,
            snapshotId: snap.snapshotId,
          },
        ],
      });

    type CoordinatedRefCategory = Parameters<
      typeof coordinateSpecialistEvidence
    >[0]['evidenceReferences'] extends ReadonlyArray<infer R> | undefined
      ? R extends { evidenceCategory: infer C }
        ? C
        : never
      : never;

    // 7. RSI claim CANNOT bind to an EMA indicator UID
    const r7 = runRef(
      `RSI is ${emaValue}.`,
      'technical_indicator_engineering',
      'indicator_engineering_engine',
      {
        evidenceCategory: 'indicator',
        snapshotPath: 'indicators[uid=ind_ema_20].value',
        observedValue: emaValue,
      }
    );
    assert.equal(r7.summary.supportedCount, 0);
    assert.equal(r7.summary.unsupportedCount, 1);

    // 8. Current indicator .value path CANNOT prove a prior-value claim
    const r8 = runRef(
      `Prior RSI reading was ${rsiValue}.`,
      'technical_indicator_engineering',
      'indicator_engineering_engine',
      {
        evidenceCategory: 'indicator',
        snapshotPath: 'indicators[uid=ind_rsi_14].value',
        observedValue: rsiValue,
      }
    );
    assert.equal(r8.summary.supportedCount, 0);
    assert.equal(r8.summary.unsupportedCount, 1);

    // 9. Delta/CVD assertion CANNOT bind to orderFlow.volumeProfile.poc
    const r9 = runRef(
      `Delta reading is ${pocValue}.`,
      'volume_order_flow',
      'order_flow_engine',
      {
        evidenceCategory: 'order_flow',
        snapshotPath: 'orderFlow.volumeProfile.poc',
        observedValue: pocValue,
      }
    );
    assert.equal(r9.summary.supportedCount, 0);
    assert.equal(r9.summary.unsupportedCount, 1);

    // 10. Duplicate-timestamp claim CANNOT bind to marketData.barCount (even when numeric values match)
    const dupCountSnap: ChartEvidenceSnapshot = {
      ...snap,
      marketData: { ...snap.marketData, barCount: 60, duplicateTimestamps: 60 },
      dataQuality: { ...snap.dataQuality, duplicateTimestamps: 60 },
    };
    const r10 = coordinateSpecialistEvidence({
      snapshot: dupCountSnap,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          specialistId: 'chart_intelligence_engine',
          findings: ['Duplicate timestamps: 60.'],
        }),
      ]),
      evidenceReferences: [
        {
          findingText: 'Duplicate timestamps: 60.',
          originatingSpecialistId: 'chart_intelligence_engine',
          evidenceCategory: 'data_quality',
          snapshotPath: 'marketData.barCount',
          observedValue: 60,
          snapshotId: dupCountSnap.snapshotId,
        },
      ],
    });
    assert.equal(r10.summary.supportedCount, 0);
    assert.equal(r10.summary.unsupportedCount, 1);

    // 11. Missing-bars assertion CANNOT bind to marketData.gapIntervalCount (even when numeric values match)
    const r11 = runRef(
      'Missing bars: 2.',
      'chart_intelligence',
      'chart_intelligence_engine',
      {
        evidenceCategory: 'data_quality',
        snapshotPath: 'marketData.gapIntervalCount',
        observedValue: 2,
      }
    );
    assert.equal(r11.summary.supportedCount, 0);
    assert.equal(r11.summary.unsupportedCount, 1);

    // 12. BOS claim CANNOT bind to structure.regime
    const r12 = runRef(
      `Confirmed bullish BOS at ${bosLevel}.`,
      'market_structure_price_action',
      'market_structure_engine',
      {
        evidenceCategory: 'structure',
        snapshotPath: 'structure.regime',
        observedValue: 'BULLISH_TREND',
      }
    );
    assert.equal(r12.summary.supportedCount, 0);
    assert.equal(r12.summary.unsupportedCount, 1);

    // 13. Regime claim CANNOT bind to structure.confirmedEvents[0]
    const r13 = runRef(
      'Structure regime is bullish.',
      'market_structure_price_action',
      'market_structure_engine',
      {
        evidenceCategory: 'structure',
        snapshotPath: 'structure.confirmedEvents[0]',
        observedValue: 'BULLISH_TREND',
      }
    );
    assert.equal(r13.summary.supportedCount, 0);
    assert.equal(r13.summary.unsupportedCount, 1);

    // 14. Symbol assertion CANNOT bind to identity.exchange
    const r14 = runRef(
      'Active symbol is BTCUSDT.',
      'chart_intelligence',
      'chart_intelligence_engine',
      {
        evidenceCategory: 'identity',
        snapshotPath: 'identity.exchange',
        observedValue: 'BINANCE-SPOT',
      }
    );
    assert.equal(r14.summary.supportedCount, 0);
    assert.equal(r14.summary.unsupportedCount, 1);

    // 15. Positive explicit-reference controls continue to pass
    const positiveCases: Array<{
      label: string;
      result: ReturnType<typeof coordinateSpecialistEvidence>;
    }> = [
      {
        label: 'exact RSI value',
        result: runRef(
          `RSI is ${rsiValue}.`,
          'technical_indicator_engineering',
          'indicator_engineering_engine',
          {
            evidenceCategory: 'indicator',
            snapshotPath: 'indicators[uid=ind_rsi_14].value',
            observedValue: rsiValue,
          }
        ),
      },
      {
        label: 'exact prior RSI value',
        result: runRef(
          `Prior RSI reading was ${rsiPrior}.`,
          'technical_indicator_engineering',
          'indicator_engineering_engine',
          {
            evidenceCategory: 'indicator',
            snapshotPath: 'indicators[uid=ind_rsi_14].priorValue',
            observedValue: rsiPrior,
          }
        ),
      },
      {
        label: 'exact identity symbol',
        result: runRef(
          'Active symbol is BTCUSDT.',
          'chart_intelligence',
          'chart_intelligence_engine',
          {
            evidenceCategory: 'identity',
            snapshotPath: 'identity.symbol',
            observedValue: 'BTCUSDT',
          }
        ),
      },
      {
        label: 'exact duplicate timestamps',
        result: runRef(
          'Duplicate timestamps: 0.',
          'chart_intelligence',
          'chart_intelligence_engine',
          {
            evidenceCategory: 'data_quality',
            snapshotPath: 'dataQuality.duplicateTimestamps',
            observedValue: 0,
          }
        ),
      },
      {
        label: 'exact structure regime',
        result: runRef(
          'Structure regime is bullish.',
          'market_structure_price_action',
          'market_structure_engine',
          {
            evidenceCategory: 'structure',
            snapshotPath: 'structure.regime',
            observedValue: 'BULLISH_TREND',
          }
        ),
      },
      {
        label: 'exact confirmed BOS event',
        result: runRef(
          `Confirmed bullish BOS at ${bosLevel}.`,
          'market_structure_price_action',
          'market_structure_engine',
          {
            evidenceCategory: 'structure',
            snapshotPath: 'structure.confirmedEvents[0]',
            observedValue: bosLevel,
          }
        ),
      },
      {
        label: 'exact candle close',
        result: runRef(
          `Latest completed candle closed at ${lcbClose.toFixed(2)}.`,
          'chart_intelligence',
          'chart_intelligence_engine',
          {
            evidenceCategory: 'candle',
            snapshotPath: 'marketData.latestCompletedBar.c',
            observedValue: lcbClose,
          }
        ),
      },
    ];
    for (const pc of positiveCases) {
      assert.equal(pc.result.summary.supportedCount, 1, `Expected positive control to pass: ${pc.label}`);
      assert.equal(pc.result.summary.unsupportedCount, 0, `Unexpected unsupported finding: ${pc.label}`);
      assert.equal(
        pc.result.supportedFindings[0]?.evidenceBinding,
        'explicit_reference',
        `Expected explicit_reference binding for ${pc.label}`
      );
    }
  });
});

describe('Correction B — Unsupported Findings in Prompt Coordination Brief', () => {
  it('surfaces unsupported findings distinctly, bounds length, and hides all internal IDs/paths', () => {
    const snapshot = makeSnapshot();
    const close = snapshot.marketData.latestCompletedBar?.c ?? 0;
    const base = coordinateSpecialistEvidence({
      snapshot,
      synthesis: makeSynthesis([
        makePacket({
          skillId: 'chart_intelligence',
          skillName: 'Chart Intelligence',
          findings: [
            `Latest completed candle closed at ${close.toFixed(2)}.`,
            'Unverified rumor claims whales accumulated at ev_abcdef1234567890 marketData.latestCompletedBar.c clm_9.',
          ],
        }),
      ]),
      expectedSpecialists: [
        { specialistId: 'order_flow_engine', specialistName: 'Order Flow Specialist' },
      ],
    });

    assert.ok(base.unsupportedFindings.length >= 1, 'Expected at least 1 unsupported finding');
    const brief = formatCoordinatedEvidenceForPrompt(base, 650);
    assert.ok(brief.length <= 650);
    assert.match(brief, /Supported by current chart evidence/i);
    assert.match(brief, /Unsupported findings/i);
    assert.match(brief, /DO NOT state as confirmed facts/i);
    assert.match(brief, /Order Flow Specialist/i);
    assert.doesNotMatch(brief, /ev_abcdef1234567890|clm_9|csf_\d+|marketData\.|supported_by_snapshot/i);

    const bounded = formatCoordinatedEvidenceForPrompt(base, 180);
    assert.ok(bounded.length <= 180);
  });

  it('delivers unsupported findings into the actual server system_instruction', async () => {
    const snap = makeSnapshot();
    const close = snap.marketData.latestCompletedBar?.c ?? 0;
    let capturedPrompt = '';
    const handler = makeHandlerWithClient(
      makeTextStreamClient(`The latest completed close is ${close.toFixed(2)}.`, (params) => {
        capturedPrompt = params.system_instruction ?? '';
      })
    );
    const mock = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Analyze the current chart and indicators.',
          requestedModel: 'auto',
          history: [],
          chartContext: 'Symbol: BTCUSDT | TF: 1h',
          quantReport: {
            sampleBars: 60,
            specialists: [
              {
                agent: 'Indicator Engineering',
                specialistId: 'indicator_engineering_engine',
                status: 'VERIFIED',
                findings: ['RSI suggests imminent breakout reversal soon.'],
              },
            ],
          },
          chartEvidenceSnapshot: snap,
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mock.res
    );

    assert.match(capturedPrompt, /Unsupported findings/i);
    assert.match(capturedPrompt, /RSI suggests imminent breakout reversal soon/i);
  });
});

describe('Correction C — Cross-Turn Chart Comparison & Bounded Cache', () => {
  it('enforces bounded LRU eviction and strict per-conversation isolation', () => {
    const cache = createBoundedSnapshotCache(3);
    const s1 = makeSnapshot({ chart: makeChart({ symbol: 'BTCUSDT' }) });
    const s2 = makeSnapshot({ chart: makeChart({ symbol: 'ETHUSDT' }) });
    const s3 = makeSnapshot({ chart: makeChart({ symbol: 'SOLUSDT' }) });
    const s4 = makeSnapshot({ chart: makeChart({ symbol: 'XRPUSDT' }) });

    cache.set('c1', s1);
    cache.set('c2', s2);
    cache.set('c3', s3);
    assert.equal(cache.size(), 3);
    // Access c1 to make it most recently used -> c2 becomes oldest
    assert.equal(cache.get('c1')?.identity.symbol, 'BTCUSDT');
    cache.set('c4', s4);
    assert.equal(cache.size(), 3);
    assert.equal(cache.get('c2'), null);
    assert.equal(cache.get('c1')?.identity.symbol, 'BTCUSDT');
    assert.equal(cache.get('c4')?.identity.symbol, 'XRPUSDT');
    assert.equal(cache.get('other_conv'), null);
  });

  it('recognizes material changes across turns, unchanged state, and missing previous snapshot honesty', () => {
    const snapBase = makeSnapshot();
    const snapSym = makeSnapshot({ chart: makeChart({ symbol: 'ETHUSDT' }) });
    const snapTf = makeSnapshot({
      chart: makeChart({ tf: '4h' }),
      meta: makeMeta({ resolution: '4h' }),
    });
    const snapBars = makeSnapshot({ bars: makeBars(61, true) });
    const snapInd = makeSnapshot({
      chart: makeChart({
        indicators: [
          { uid: 'ind_rsi_14', id: 'rsi', name: 'RSI', period: 21, visible: true },
        ] as unknown as ChartConfig['indicators'],
      }),
    });
    const snapFresh = makeSnapshot({ nowMs: BASE_TIME + 59 * HOUR_MS + 10 * 86_400_000 });

    const history = [
      { role: 'user' as const, text: 'Analyze BTCUSDT 1h.' },
      { role: 'assistant' as const, text: 'BTCUSDT 1h close held steady.' },
    ];

    const unchanged = detectAndResolveFollowUp({
      prompt: 'What changed since the last analysis?',
      history,
      currentSnapshot: snapBase,
      previousSnapshot: snapBase,
    });
    assert.equal(unchanged.comparisonAvailable, true);
    assert.equal(unchanged.previousChartChanged, false);

    for (const [label, next, dim] of [
      ['symbol', snapSym, 'symbol'],
      ['timeframe', snapTf, 'timeframe'],
      ['bars', snapBars, 'bars'],
      ['indicators', snapInd, 'indicators'],
      ['freshness', snapFresh, 'freshness'],
    ] as const) {
      const res = detectAndResolveFollowUp({
        prompt: 'What changed since the last analysis?',
        history,
        currentSnapshot: next,
        previousSnapshot: snapBase,
      });
      assert.equal(res.previousChartChanged, true, `${label} should be detected as changed`);
      assert.ok(res.changedDimensions.includes(dim), `${label} should include ${dim}`);
    }

    const noPrev = detectAndResolveFollowUp({
      prompt: 'What changed since the last analysis?',
      history,
      currentSnapshot: snapBase,
      previousSnapshot: null,
    });
    assert.equal(noPrev.comparisonUnavailable, true);
    assert.match(noPrev.promptGuidance, /cannot be established/i);
  });

  it('transports previousChartEvidenceSnapshot end-to-end and never uses previous snapshot as current evidence', async () => {
    const prevSnap = makeSnapshot({ bars: makeBars(60, true, 0) });
    const currSnap = makeSnapshot({ bars: makeBars(60, true, 1_000) });
    const prevClose = prevSnap.marketData.latestCompletedBar?.c ?? 0;
    let capturedSysPrompt = '';
    const handler = makeHandlerWithClient(
      // Model mistakenly quotes the PREVIOUS snapshot's close as current!
      makeTextStreamClient(`The latest completed close is ${prevClose.toFixed(2)}.`, (params) => {
        capturedSysPrompt = params.system_instruction ?? '';
      })
    );
    const fetchFn: typeof fetch = async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
        previousChartEvidenceSnapshot?: ChartEvidenceSnapshot;
      };
      assert.equal(parsedBody.previousChartEvidenceSnapshot?.snapshotId, prevSnap.snapshotId);
      const mock = makeSseMockRes();
      await handler(
        { body: parsedBody, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as Request,
        mock.res
      );
      return new Response(mock.chunks.join(''), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const result = await runIterativeAiTurn({
      prompt: 'What changed since the last analysis?',
      requestedModel: 'auto',
      history: [
        { role: 'user', text: 'Analyze BTCUSDT.' },
        { role: 'assistant', text: `Previous completed close was ${prevClose.toFixed(2)}.` },
      ],
      conversationId: 'conv_xturn',
      requestId: 'req_xturn_2',
      aMsgId: 'msg_xturn_2',
      initialMemory: createEmptyConversationMemory('conv_xturn', { symbol: 'BTCUSDT', tf: '1h' }),
      autoApply: false,
      maxIterations: 1,
      signal: new AbortController().signal,
      fetchFn,
      buildQuantPayload: () => ({
        report: {},
        telemetry: 'Symbol: BTCUSDT | TF: 1h',
        chartEvidenceSnapshot: currSnap,
      }),
      getChart: () => makeChart(),
      getBars: () => makeBars(60, true, 1_000),
      getOverlays: () => ({ showVP: true, showSessions: false, showDrawings: true }),
      getCurrentEvidenceSnapshot: () => currSnap,
      getPreviousEvidenceSnapshot: () => prevSnap,
      runActionBatch: () => null,
    });

    assert.match(capturedSysPrompt, /Historical comparison context ONLY/i);
    assert.equal(result.claimVerification?.audited, true);
    assert.equal(result.claimVerification?.contradictedCount, 1, 'Previous close must be contradicted against current snapshot');
    assert.doesNotMatch(result.accumulatedText, new RegExp(prevClose.toFixed(2)));
  });

  it('persists only accepted non-stale non-cancelled non-superseded turn snapshots and isolates across conversations', async () => {
    const cache = createBoundedSnapshotCache(12);
    const snap1 = makeSnapshot({ bars: makeBars(60, true, 0) });
    const snapStale = makeSnapshot({ bars: makeBars(60, true, 300) });
    const snapCancelled = makeSnapshot({ bars: makeBars(60, true, 600) });
    const snapSuperseded = makeSnapshot({ bars: makeBars(60, true, 900) });
    const snap2 = makeSnapshot({ bars: makeBars(60, true, 1_200) });

    // Turn 1 succeeds -> stored for conv_a
    assert.equal(
      recordAcceptedTurnSnapshot({
        cache,
        conversationId: 'conv_a',
        snapshot: snap1,
        staleSuppressed: false,
        aborted: false,
        superseded: false,
      }),
      true
    );

    // Stale, cancelled, and superseded turns must NOT overwrite snap1
    assert.equal(
      recordAcceptedTurnSnapshot({
        cache,
        conversationId: 'conv_a',
        snapshot: snapStale,
        staleSuppressed: true,
        aborted: false,
      }),
      false
    );
    assert.equal(
      recordAcceptedTurnSnapshot({
        cache,
        conversationId: 'conv_a',
        snapshot: snapCancelled,
        staleSuppressed: false,
        aborted: true,
      }),
      false
    );
    assert.equal(
      recordAcceptedTurnSnapshot({
        cache,
        conversationId: 'conv_a',
        snapshot: snapSuperseded,
        staleSuppressed: false,
        aborted: false,
        superseded: true,
      }),
      false
    );
    assert.equal(cache.get('conv_a')?.snapshotId, snap1.snapshotId);

    // Different conversation NEVER receives conv_a's snapshot
    assert.equal(cache.get('conv_b'), null);

    // Next turn in conv_a retrieves snap1 and sends it; server validates malformed previous snapshots safely
    const sentPrevIds: Array<string | undefined> = [];
    const handler = makeHandlerWithClient(
      makeTextStreamClient(`The latest completed close is ${(snap2.marketData.latestCompletedBar?.c ?? 0).toFixed(2)}.`)
    );
    const fetchFn: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        previousChartEvidenceSnapshot?: ChartEvidenceSnapshot;
      };
      sentPrevIds.push(body.previousChartEvidenceSnapshot?.snapshotId);
      const mock = makeSseMockRes();
      await handler(
        { body, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as Request,
        mock.res
      );
      return new Response(mock.chunks.join(''), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const prevForA = cache.get('conv_a');
    await runIterativeAiTurn({
      prompt: 'What changed since the last analysis?',
      requestedModel: 'auto',
      history: [{ role: 'assistant', text: 'Previous BTCUSDT analysis completed.' }],
      conversationId: 'conv_a',
      requestId: 'req_a2',
      aMsgId: 'msg_a2',
      initialMemory: createEmptyConversationMemory('conv_a', { symbol: 'BTCUSDT', tf: '1h' }),
      autoApply: false,
      maxIterations: 1,
      signal: new AbortController().signal,
      fetchFn,
      buildQuantPayload: () => ({
        report: {},
        telemetry: 'Symbol: BTCUSDT | TF: 1h',
        chartEvidenceSnapshot: snap2,
      }),
      getChart: () => makeChart(),
      getBars: () => makeBars(60, true, 1_200),
      getOverlays: () => ({ showVP: true, showSessions: false, showDrawings: true }),
      getCurrentEvidenceSnapshot: () => snap2,
      getPreviousEvidenceSnapshot: () => prevForA,
      runActionBatch: () => null,
    });
    assert.deepEqual(sentPrevIds, [snap1.snapshotId]);

    // Malformed previous snapshot fails closed on server without crashing
    const mockBadPrev = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'What changed since the last analysis?',
          requestedModel: 'auto',
          history: [{ role: 'assistant', text: 'Previous BTCUSDT analysis.' }],
          chartContext: 'Symbol: BTCUSDT | TF: 1h',
          chartEvidenceSnapshot: snap2,
          previousChartEvidenceSnapshot: { snapshotId: 'tampered', bad: true },
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mockBadPrev.res
    );
    assert.ok(mockBadPrev.events().some((e) => e.type === 'done'));
  });
});

describe('Correction D — Live Runtime Ambiguity Clarification', () => {
  it('distinguishes relevant history from unrelated chat and empty history', () => {
    assert.equal(
      detectAmbiguousReferenceNeedingClarification({ prompt: 'Why?', history: [] }).needsClarification,
      true
    );
    assert.equal(
      detectAmbiguousReferenceNeedingClarification({
        prompt: 'Why?',
        history: [{ role: 'assistant', text: 'Hello! How can I help you today?' }],
      }).needsClarification,
      true
    );
    assert.equal(
      detectAmbiguousReferenceNeedingClarification({
        prompt: 'Why?',
        history: [{ role: 'assistant', text: 'The RSI indicator shows weakening bullish momentum near resistance.' }],
      }).needsClarification,
      false
    );
    assert.equal(
      detectAmbiguousReferenceNeedingClarification({
        prompt: 'Compare those levels.',
        history: [{ role: 'assistant', text: 'Only 64000 was mentioned.' }],
      }).needsClarification,
      true
    );
    assert.equal(
      detectAmbiguousReferenceNeedingClarification({
        prompt: 'Compare those levels.',
        history: [{ role: 'assistant', text: 'Support sits at 63500 while resistance stands at 65200.' }],
      }).needsClarification,
      false
    );
    assert.equal(
      detectAmbiguousReferenceNeedingClarification({
        prompt: 'Why?',
        history: [],
        hasPendingClarification: true,
      }).needsClarification,
      false
    );
  });

  it('short-circuits unresolvable follow-ups with zero Gemini calls while leaving educational questions and chart actions intact', async () => {
    let geminiCalls = 0;
    const handler = makeHandlerWithClient(
      makeTextStreamClient('Normal model answer.', () => {
        geminiCalls++;
      })
    );

    // 1. "Why?" with unrelated history -> zero Gemini call clarification
    const mockWhyUnrel = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Why?',
          requestedModel: 'auto',
          history: [{ role: 'assistant', text: 'Good morning! Nice weather today.' }],
          chartContext: '',
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mockWhyUnrel.res
    );
    assert.equal(geminiCalls, 0);
    assert.equal(mockWhyUnrel.events().find((e) => e.type === 'meta')?.intent, 'clarify');
    assert.match(
      mockWhyUnrel.events().filter((e) => e.type === 'delta').map((e) => e.text ?? '').join(''),
      /which specific/i
    );

    // 2. "Why?" with relevant chart context -> calls Gemini normally
    const mockWhyRel = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Why?',
          requestedModel: 'auto',
          history: [{ role: 'assistant', text: 'The candle closed below resistance with bearish momentum.' }],
          chartContext: '',
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mockWhyRel.res
    );
    assert.equal(geminiCalls, 1);

    // 3. Educational question without chart data -> calls Gemini normally
    const mockEdu = makeSseMockRes();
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
      mockEdu.res
    );
    assert.equal(geminiCalls, 2);

    // 4. Clear chart action -> NOT intercepted as conversational clarification
    const mockAct = makeSseMockRes();
    await handler(
      {
        body: {
          prompt: 'Add RSI 14 to the chart.',
          requestedModel: 'auto',
          history: [],
          chartContext: 'Symbol: BTCUSDT | TF: 1h',
        },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
      } as Request,
      mockAct.res
    );
    assert.equal(geminiCalls, 3);
    assert.notEqual(mockAct.events().find((e) => e.type === 'meta')?.routeReason, 'ambiguous_followup_clarification');
  });
});

describe('Correction E — Meaning-Preserving Metadata Sanitization', () => {
  it('preserves exact epistemic meaning without turning contradicted, unsupported, or partial statuses into verified claims', () => {
    const c = sanitizeUserFacingMetadata('That claim was contradicted_by_snapshot.');
    assert.doesNotMatch(c.text, /contradicted_by_snapshot/i);
    assert.doesNotMatch(c.text, /\bverified\b/i);
    assert.equal(c.text, 'That claim was contradicted by the chart evidence.');

    const u = sanitizeUserFacingMetadata('That claim was unsupported_by_snapshot.');
    assert.doesNotMatch(u.text, /unsupported_by_snapshot/i);
    assert.doesNotMatch(u.text, /\bverified\b/i);
    assert.equal(u.text, 'That claim was unsupported by the chart evidence.');

    const p = sanitizeUserFacingMetadata('Audit ran with targeted_partial mode.');
    assert.doesNotMatch(p.text, /targeted_partial/i);
    assert.doesNotMatch(p.text, /\bfully\s+verified\b|\bverified\b/i);
    assert.equal(p.text, 'Audit ran with partial verification coverage mode.');

    const s = sanitizeUserFacingMetadata('Reading is supported_by_snapshot.');
    assert.doesNotMatch(s.text, /supported_by_snapshot/i);
    assert.doesNotMatch(s.text, /\bfully\s+verified\b|\bverified\b|\bproven\b/i);
    assert.equal(s.text, 'Reading is supported by the available chart evidence.');
  });

  it('preserves ordinary market prose, numbers, indicators, and fenced code blocks verbatim, with empty-prose fallback', () => {
    const ordinary = sanitizeUserFacingMetadata(
      'RSI 14 is supported near 64250.50 while EMA 20 holds verified structure.'
    );
    assert.equal(ordinary.redactedTokenCount, 0);
    assert.equal(
      ordinary.text,
      'RSI 14 is supported near 64250.50 while EMA 20 holds verified structure.'
    );

    const withCode = [
      'Checked ev_abcdef1234567890_b60 (clm_12, csf_3, req_abc_iter0) at marketData.latestCompletedBar.c.',
      '```ts',
      'const ref = "ev_abcdef1234567890";',
      '  const keepIndent = true;',
      '```',
    ].join('\n');
    const cleaned = sanitizeUserFacingMetadata(withCode);
    assert.doesNotMatch(cleaned.text.split('```')[0] ?? '', /ev_abcdef|clm_12|csf_3|req_abc_iter0|marketData\.latestCompletedBar/);
    assert.match(cleaned.text, /const ref = "ev_abcdef1234567890";/);
    assert.match(cleaned.text, /\n {2}const keepIndent = true;/);

    const onlyInternal = sanitizeUserFacingMetadata('clm_1 csf_2 req_x_iter0');
    assert.match(onlyInternal.text, /internal details were omitted/i);
  });
});

describe('Batch 4.5D — Complete Canonical SnapshotDiffDimension Stale-Delivery Coverage', () => {
  it('blocks audited delivery across every canonical mutable chart-evidence dimension', () => {
    const baseChart = makeChart();
    const baseBars = makeBars(60, true);
    const baseMeta = makeMeta();
    const baseSnap = makeSnapshot({ chart: baseChart, bars: baseBars, meta: baseMeta });
    const expected = createEvidenceTurnIdentity({
      requestId: 'req_dim',
      conversationId: 'conv_dim',
      iteration: 0,
      snapshot: baseSnap,
    });
    const audited = makeAuditedSummary(baseSnap.snapshotId);

    const cases: Array<{ expectedDim: SnapshotDiffDimension; next: ChartEvidenceSnapshot }> = [
      {
        expectedDim: 'symbol',
        next: makeSnapshot({ chart: makeChart({ symbol: 'ETHUSDT' }), bars: baseBars, meta: baseMeta }),
      },
      {
        expectedDim: 'timeframe',
        next: makeSnapshot({ chart: makeChart({ tf: '4h' }), bars: baseBars, meta: makeMeta({ resolution: '4h' }) }),
      },
      {
        expectedDim: 'marketType',
        next: makeSnapshot({
          chart: makeChart({ marketType: 'usdm' }),
          bars: baseBars,
          meta: makeMeta({ marketType: 'usdm', exchange: 'BINANCE-USDM', provider: 'Binance USDⓈ-M Futures Public Data' }),
        }),
      },
      {
        expectedDim: 'exchange',
        next: makeSnapshot({
          chart: baseChart,
          bars: baseBars,
          meta: makeMeta({ provider: 'Custom Feed' }),
        }),
      },
      {
        expectedDim: 'chartType',
        next: makeSnapshot({ chart: makeChart({ type: 'heikin' }), bars: baseBars, meta: baseMeta }),
      },
      {
        expectedDim: 'mode',
        next: makeSnapshot({ chart: baseChart, bars: baseBars, meta: makeMeta({ status: 'DELAYED' }) }),
      },
      {
        expectedDim: 'replay',
        next: makeSnapshot({ chart: baseChart, bars: baseBars, meta: baseMeta, isReplayActive: true }),
      },
      {
        expectedDim: 'freshness',
        next: makeSnapshot({
          chart: baseChart,
          bars: baseBars,
          meta: baseMeta,
          nowMs: BASE_TIME + 59 * HOUR_MS + 10 * 86_400_000,
        }),
      },
      {
        expectedDim: 'bars',
        next: makeSnapshot({ chart: baseChart, bars: makeBars(61, true), meta: baseMeta }),
      },
      {
        expectedDim: 'completedBar',
        next: makeSnapshot({ chart: baseChart, bars: makeBars(60, true, 500), meta: baseMeta }),
      },
      {
        expectedDim: 'formingBar',
        next: (() => {
          const b = makeBars(60, true);
          b[59] = { ...b[59], c: b[59].c + 250, h: b[59].h + 250 };
          return makeSnapshot({ chart: baseChart, bars: b, meta: baseMeta });
        })(),
      },
      {
        expectedDim: 'indicators',
        next: makeSnapshot({
          chart: makeChart({
            indicators: [
              { uid: 'ind_rsi_14', id: 'rsi', name: 'RSI', period: 21, visible: true },
            ] as unknown as ChartConfig['indicators'],
          }),
          bars: baseBars,
          meta: baseMeta,
        }),
      },
      {
        expectedDim: 'drawings',
        next: makeSnapshot({
          chart: makeChart({
            drawings: [
              { id: 1, tool: 'hline', p1: { t: BASE_TIME, price: 64500 }, color: '#fff', width: 1, visible: true },
            ] as unknown as ChartConfig['drawings'],
          }),
          bars: baseBars,
          meta: baseMeta,
        }),
      },
      {
        expectedDim: 'overlays',
        next: makeSnapshot({
          chart: baseChart,
          bars: baseBars,
          meta: baseMeta,
          overlays: { showVP: false, showSessions: true, showDrawings: false },
        }),
      },
      {
        expectedDim: 'orderFlow',
        next: (() => {
          const b = makeBars(60, true).map((bar, idx) =>
            idx === 5 ? { ...bar, v: bar.v * 20 } : bar
          );
          return makeSnapshot({
            chart: baseChart,
            bars: b,
            meta: makeMeta({ hasL2: true, hasFootprint: true }),
          });
        })(),
      },
      {
        expectedDim: 'dataQuality',
        next: makeSnapshot({
          chart: baseChart,
          bars: baseBars.map((bar) => ({ ...bar, volumeClass: 'SYNTHETIC_DEMO' as Bar['volumeClass'] })),
          meta: baseMeta,
        }),
      },
    ];

    for (const c of cases) {
      const gate = evaluateEvidenceFreshnessGate({
        expected,
        expectedSnapshot: baseSnap,
        currentConversationId: 'conv_dim',
        latestRequestId: 'req_dim',
        aborted: false,
        alreadyPublished: false,
        currentSnapshot: c.next,
        serverClaimVerification: audited,
      });
      assert.equal(gate.allowed, false, `Dimension ${c.expectedDim} must block stale delivery`);
      assert.ok(
        gate.changedDimensions.includes(c.expectedDim),
        `Expected ${c.expectedDim} in changedDimensions, got [${gate.changedDimensions.join(', ')}]`
      );
      assert.doesNotMatch(gate.userMessage ?? '', /ev_[a-f0-9]+|clm_\d+|csf_\d+/i);
    }
  });

  it('silently drops stale delivery on cancel, duplicate completion, conversation switch, and superseded request', () => {
    const snap = makeSnapshot();
    const expected = createEvidenceTurnIdentity({
      requestId: 'req_old',
      conversationId: 'conv_a',
      iteration: 0,
      snapshot: snap,
    });
    const audited = makeAuditedSummary(snap.snapshotId);

    for (const [label, overrides, reason] of [
      ['cancelled', { aborted: true }, 'request_cancelled'],
      ['duplicate', { alreadyPublished: true }, 'duplicate_completion'],
      ['switched', { currentConversationId: 'conv_b' }, 'conversation_switched'],
      ['superseded', { latestRequestId: 'req_new' }, 'request_superseded'],
    ] as const) {
      const gate = evaluateEvidenceFreshnessGate({
        expected,
        expectedSnapshot: snap,
        currentConversationId: 'conv_a',
        latestRequestId: 'req_old',
        aborted: false,
        alreadyPublished: false,
        currentSnapshot: snap,
        serverClaimVerification: audited,
        ...overrides,
      });
      assert.equal(gate.suppressSilently, true, label);
      assert.deepEqual(gate.reasons, [reason]);
    }
  });
});

describe('Integrated Batch 4.5C–4.5E — End-to-End Orchestration & SSE', () => {
  it('withholds stale analysis on post-verification chart change with zero retry Gemini calls', async () => {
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
      initialMemory: createEmptyConversationMemory('conv_stale_e2e', { symbol: 'BTCUSDT', tf: '1h' }),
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

    assert.equal(geminiCalls, 1);
    assert.equal(result.staleResponse?.suppressed, true);
    assert.ok(result.staleResponse?.reasons.includes('symbol_changed'));
    assert.doesNotMatch(result.accumulatedText, new RegExp(closeVal.toFixed(2)));
  });

  it('preserves audit safeguards across Hydrogen failover and withholds full response on truncation', async () => {
    const snap = makeSnapshot();
    const modelsTried: string[] = [];
    const failoverClient: GeminiInteractionsClientLike = {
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
    const failoverHandler = makeHandlerWithClient(failoverClient);
    const mockFail = makeSseMockRes();
    await failoverHandler(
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
      mockFail.res
    );
    assert.ok(modelsTried.length >= 2);
    assert.equal(mockFail.events().find((e) => e.type === 'done')?.claimVerification?.contradictedCount, 1);
    assert.doesNotMatch(
      mockFail.events().filter((e) => e.type === 'delta').map((e) => e.text ?? '').join(''),
      /999999/
    );

    const truncText = Array.from(
      { length: CLAIM_VERIFIER_LIMITS.maxSentences + 4 },
      () => 'The latest completed close is 12345.'
    ).join(' ');
    const truncHandler = makeHandlerWithClient(makeTextStreamClient(truncText));
    const mockTrunc = makeSseMockRes();
    await truncHandler(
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
      mockTrunc.res
    );
    assert.equal(mockTrunc.events().find((e) => e.type === 'done')?.claimVerification?.truncatedClaims, true);
    assert.match(
      mockTrunc.events().filter((e) => e.type === 'delta').map((e) => e.text ?? '').join(''),
      /exceeded the verification limits/i
    );
  });

  it('silently discards superseded requests and switched conversations and preserves metadata hygiene', async () => {
    const snap = makeSnapshot();
    const close = snap.marketData.latestCompletedBar?.c ?? 0;
    const tracker = createActiveRequestTracker();
    tracker.register('conv_race', 'req_1');
    const handler = makeHandlerWithClient(
      makeTextStreamClient(`The latest completed close is ${close.toFixed(2)} (contradicted_by_snapshot ev_0123456789abcdef).`)
    );

    const fetchFn: typeof fetch = async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}'));
      const mock = makeSseMockRes();
      await handler(
        { body: parsedBody, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as Request,
        mock.res
      );
      tracker.register('conv_race', 'req_2');
      return new Response(mock.chunks.join(''), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const resRace = await runIterativeAiTurn({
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
      runActionBatch: () => null,
    });
    assert.equal(resRace.staleResponse?.suppressed, true);
    assert.deepEqual(resRace.staleResponse?.reasons, ['request_superseded']);
    assert.equal(resRace.accumulatedText, '');

    // Direct server check confirms metadata sanitizer never turns contradicted_by_snapshot into "verified"
    const mockSan = makeSseMockRes();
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
      mockSan.res
    );
    const sanDelta = mockSan.events().filter((e) => e.type === 'delta').map((e) => e.text ?? '').join('');
    assert.doesNotMatch(sanDelta, /contradicted_by_snapshot|ev_0123456789abcdef/i);
    assert.doesNotMatch(sanDelta, /\bverified\b/i);
  });
});
