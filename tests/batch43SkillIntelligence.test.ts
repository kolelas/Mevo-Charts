import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import { createAiChatHandler, type InteractionsStreamEventLike } from '../server/aiChatHandler';
import { type ConnectedAiModel, SUPPORTED_GEMINI_MODELS } from '../server/aiModels';
import { ConcurrencyGuard } from '../server/requestProtection';
import {
  type ActionExecutionAdapters,
  type ActionExecutionItem,
  executeValidatedActionBatch,
  type OverlayStateSnapshot,
} from '../src/engine/ai/actionExecutor';
import { createEmptyConversationMemory } from '../src/engine/ai/conversationMemory';
import { runIterativeAiTurn } from '../src/engine/ai/iterativeOrchestrator';
import {
  buildCapabilityReadinessSnapshot,
  buildCompactGuidanceBlock,
  describeAuditorChallenge,
  getSkillById,
  MEVO_AI_SKILLS,
  planSkillsForRequest,
  REQUIRED_SKILL_IDS,
  resolveSpecialistEngineId,
  runAuditorCrossChecks,
  runSkillSystemSelfEvaluation,
  SKILL_CAPABILITY_READINESS_SPECS,
  summarizeSkillPlan,
  synthesizeSpecialistEvidence,
  validateSkillRegistryIntegrity,
} from '../src/engine/ai/skills/index';
import { buildKnowledgeRagPacket, routeSpecialistRoles, SKILL_TO_SPECIALIST_ROLE_MAP } from '../src/engine/knowledge/index';
import { runQuantAnalysis } from '../src/engine/quant/agents';
import type { Bar, ChartConfig } from '../src/types/mevo';

function makeSampleBars(count = 140): Bar[] {
  const bars: Bar[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 420 + Math.cos(i / 11) * 240;
    const base = 91_500 + i * 15 + wave;
    const o = base - 20;
    const c = base + 20;
    bars.push({
      t: start + i * 3_600_000,
      o,
      h: Math.max(o, c) + 90,
      l: Math.min(o, c) - 90,
      c,
      v: 140 + (i % 9) * 15,
      buyVol: 78,
      sellVol: 62,
      delta: 16,
    });
  }
  return bars;
}

describe('MEVO Batch 4.3 — Enriched 11-Skill Definitions & Capability Readiness Model', () => {
  it('attaches stable specialistId, analyticalProcedures, failureConditions, and competencyTestIds to all 11 skills', () => {
    const audit = validateSkillRegistryIntegrity();
    assert.equal(audit.ok, true, `Registry audit failed: ${audit.errors.join('; ')}`);
    assert.equal(MEVO_AI_SKILLS.length, 11);

    for (const id of REQUIRED_SKILL_IDS) {
      const skill = getSkillById(id);
      assert.ok(skill.specialistId, `Skill ${id} must declare stable specialistId`);
      assert.ok((skill.analyticalProcedures?.length ?? 0) >= 2, `Skill ${id} must declare analyticalProcedures`);
      assert.ok((skill.failureConditions?.length ?? 0) >= 2, `Skill ${id} must declare failureConditions`);
      assert.ok((skill.competencyTestIds?.length ?? 0) >= 1, `Skill ${id} must declare competencyTestIds`);
      assert.ok(SKILL_CAPABILITY_READINESS_SPECS[id], `Skill ${id} must have a capability readiness spec`);
      assert.ok(SKILL_TO_SPECIALIST_ROLE_MAP[id], `Skill ${id} must map to a Knowledge Centre specialist role`);
    }
  });

  it('builds an honest capability readiness snapshot separating availability, activation, execution, evidence, and validation (no fake percentages)', () => {
    const plan = planSkillsForRequest({
      prompt: 'Find out whether this setup has worked historically.',
      activeMarketType: 'spot',
    });
    const synthesis = synthesizeSpecialistEvidence({
      plan,
      quantReport: null,
      chartSummary: { symbol: 'BTCUSDT', timeframe: '1h', barCount: 120 },
    });
    const snapshot = buildCapabilityReadinessSnapshot(plan, synthesis);
    assert.equal(snapshot.entries.length, 11);
    assert.equal(/\d+\s*%/.test(snapshot.summaryNote), false, 'must never fabricate readiness percentages');

    const stratEntry = snapshot.entries.find((e) => e.skillId === 'strategy_research');
    const flowEntry = snapshot.entries.find((e) => e.skillId === 'volume_order_flow');
    assert.equal(stratEntry?.available, true);
    assert.equal(stratEntry?.activated, true);
    assert.equal(stratEntry?.executionState, 'configured_not_executed');
    assert.equal(stratEntry?.validationStatus, 'not_executed');
    assert.equal(flowEntry?.available, true);
    assert.equal(flowEntry?.activated, false);
    assert.equal(flowEntry?.executionState, 'configured_not_executed');
  });
});

describe('MEVO Batch 4.3 — Hybrid Multi-Signal Skill Routing & Paraphrased Intent Understanding', () => {
  const paraphrasedCases: Array<{ prompt: string; expectedPrimary: string; expectedSupport?: string }> = [
    {
      prompt: 'Find out whether this setup has worked historically.',
      expectedPrimary: 'strategy_research',
      expectedSupport: 'quantitative_mathematics',
    },
    {
      prompt: 'Compare the results against a simple trend-following approach.',
      expectedPrimary: 'strategy_research',
      expectedSupport: 'quantitative_mathematics',
    },
    {
      prompt: 'Why does this indicator behave differently during a sideways market?',
      expectedPrimary: 'technical_indicator_engineering',
    },
    {
      prompt: 'Find the most common conditions before these breakouts.',
      expectedPrimary: 'quantitative_mathematics',
      expectedSupport: 'market_structure_price_action',
    },
    {
      prompt: 'Can you check whether this pattern is actually reliable?',
      expectedPrimary: 'quantitative_mathematics',
    },
    {
      prompt: 'Build an indicator that identifies this behaviour.',
      expectedPrimary: 'indicator_mevo_script_creation',
    },
    {
      prompt: 'Explain what is happening here, then mark it on my chart.',
      expectedPrimary: 'chart_intelligence',
      expectedSupport: 'chart_visualization_rendering',
    },
    {
      prompt: 'Compare the higher timeframe structure with the current chart.',
      expectedPrimary: 'multi_timeframe_sessions',
      expectedSupport: 'market_structure_price_action',
    },
  ];

  it('routes all 8 natural paraphrased requests accurately with explainable score breakdowns', () => {
    for (const tc of paraphrasedCases) {
      const plan = planSkillsForRequest({ prompt: tc.prompt });
      assert.equal(
        plan.primarySkill.skillId,
        tc.expectedPrimary,
        `Prompt "${tc.prompt}" routed to ${plan.primarySkill.skillId}, expected ${tc.expectedPrimary}`
      );
      if (tc.expectedSupport) {
        assert.ok(
          plan.supportingSkills.some((s) => s.skillId === tc.expectedSupport),
          `Prompt "${tc.prompt}" missing supporting skill ${tc.expectedSupport} (got ${plan.supportingSkills.map((s) => s.skillId).join(',')})`
        );
      }
      assert.ok((plan.topCandidateScores?.length ?? 0) >= 1);
      assert.ok(plan.topCandidateScores?.[0]?.scoreBreakdown);
      assert.ok(plan.routingConfidence);
    }
  });

  it('flags genuinely vague prompts with low routingConfidence and clarification flag while inheriting conversation context on follow-ups', () => {
    const vague = planSkillsForRequest({ prompt: 'check this' });
    assert.equal(vague.routingConfidence, 'low');
    assert.equal(vague.needsRoutingClarification, true);
    assert.ok(vague.routingClarificationReason);

    const withContext = planSkillsForRequest({
      prompt: 'check this',
      conversationContextTerms: ['strategy backtest walk-forward sharpe'],
      activeTask: 'evaluate breakout strategy',
    });
    assert.equal(withContext.primarySkill.skillId, 'strategy_research');
    assert.equal(withContext.needsRoutingClarification, false);
  });
});

describe('MEVO Batch 4.3 — Stable Specialist ID Matching, Shared Evidence & Truthful Execution States', () => {
  it('emits stable specialistId from runQuantAnalysis and matches every deterministic specialist report without display-string comparison', () => {
    const bars = makeSampleBars(140);
    const chart: ChartConfig = {
      id: 'chart_b43_agents',
      symbol: 'BTCUSDT',
      tf: '1h',
      type: 'candle',
      marketType: 'spot',
      viewCount: 120,
      indicators: [{ uid: 'u1', id: 'rsi', period: 14, color: '#2EC4B6', width: 1.5, visible: true }],
      drawings: [],
      logScale: false,
      autoScale: true,
      showFootprint: false,
    } as unknown as ChartConfig;

    const report = runQuantAnalysis({
      chart,
      bars,
      meta: {
        provider: 'Binance',
        exchange: 'Binance Spot',
        marketType: 'spot',
        hasL2: false,
        status: 'LIVE',
        resolution: '1h',
      } as never,
    });

    assert.equal(report.specialists.length, 8);
    for (const sp of report.specialists) {
      assert.ok(sp.specialistId, `Specialist "${sp.agent}" must include stable specialistId`);
      assert.equal(resolveSpecialistEngineId(sp), sp.specialistId);
    }

    const plan = planSkillsForRequest({
      prompt: 'Compare the higher timeframe structure with the current chart.',
    });
    const synthesis = synthesizeSpecialistEvidence({
      plan,
      quantReport: report,
      chartSummary: { symbol: 'BTCUSDT', timeframe: '1h', barCount: 140, provider: 'Binance' },
    });

    // Both chart_intelligence and multi_timeframe_sessions use chart_intelligence_engine
    const ciPacket = synthesis.specialistPackets.find((p) => p.skillId === 'chart_intelligence');
    const mtfPacket = synthesis.specialistPackets.find((p) => p.skillId === 'multi_timeframe_sessions');
    assert.ok(ciPacket);
    assert.ok(mtfPacket);
    assert.equal(ciPacket.executionState, 'validated_deterministic');
    assert.equal(ciPacket.isSharedEvidence, false);
    assert.equal(mtfPacket.executionState, 'validated_deterministic');
    assert.equal(mtfPacket.isSharedEvidence, true);
    assert.equal(mtfPacket.originatingSpecialistId, 'chart_intelligence_engine');
    assert.match(synthesis.methodologyNote, /shared/i);
  });

  it('never defaults unexecuted skills to partial validationStatus', () => {
    const plan = planSkillsForRequest({
      prompt: 'Analyze the latest BOS vs CHoCH swing break and unfilled FVG zones.',
    });
    const synthesis = synthesizeSpecialistEvidence({
      plan,
      quantReport: null,
      chartSummary: { symbol: 'BTCUSDT', timeframe: '4h', barCount: 120 },
    });
    for (const pkt of synthesis.specialistPackets) {
      assert.notEqual(pkt.validationStatus, 'partial', `Unexecuted skill ${pkt.skillId} must not default to partial`);
      assert.equal(pkt.executionState, 'configured_not_executed');
      assert.equal(pkt.validationStatus, 'not_executed');
    }
  });
});

describe('MEVO Batch 4.3 — Reconciled Knowledge Centre Specialist Routing & Retrieval', () => {
  it('prevents Strategy Research Skill from displaying Indicator Intelligence Specialist even when active indicators exist', () => {
    const plan = planSkillsForRequest({
      prompt: 'Find out whether this indicator setup has worked historically on my chart.',
      activeIndicatorIds: ['ema', 'rsi'],
    });
    assert.equal(plan.primarySkill.skillId, 'strategy_research');

    const rag = buildKnowledgeRagPacket(
      'Find out whether this indicator setup has worked historically on my chart.',
      {
        activeIndicatorIds: ['ema', 'rsi'],
        preferredDomains: plan.resolvedKnowledgeDomains,
        primarySkillId: plan.primarySkill.skillId,
        supportingSkillIds: plan.supportingSkills.map((s) => s.skillId),
        hasChartState: true,
      }
    );
    assert.equal(rag.specialistPlan.primaryRole.id, 'strategy_research_specialist');
    assert.equal(rag.specialistPlan.alignmentStatus, 'aligned');
    assert.equal(rag.specialistPlan.coordinatedWithSkillId, 'strategy_research');

    // Also test standalone routeSpecialistRoles with skillPlan alignment
    const direct = routeSpecialistRoles('Check this indicator reading on my chart', [], {
      hasActiveIndicators: true,
      activeIndicatorIds: ['bb'],
      primarySkillId: 'strategy_research',
    });
    assert.equal(direct.primaryRole.id, 'strategy_research_specialist');
    assert.equal(direct.alignmentStatus, 'aligned');
  });
});

describe('MEVO Batch 4.3 — Statistically Rigorous Auditor & Human-Readable Labels', () => {
  it('replaces overconfident high_p_value_noise wording with predeclared alpha=0.05 and non-conclusive caveats', () => {
    const plan = planSkillsForRequest({
      prompt: 'Can you check whether this pattern is actually reliable?',
    });

    const flagsHighP = runAuditorCrossChecks({
      plan,
      quantReport: {
        sampleBars: 45,
        stats: {
          sampleSize: 45,
          meanReturnPct: 0.08,
          stdDevPct: 1.1,
          tStatistic: 0.49,
          twoSidedPValue: 0.62,
        } as never,
      },
    });
    const highP = flagsHighP.find((f) => f.code === 'high_p_value_noise');
    assert.ok(highP);
    assert.doesNotMatch(highP.summary, /indistinguishable from sampling noise/i);
    assert.match(highP.summary, /Absence of significance does not prove no effect exists/i);
    assert.equal(highP.statisticalDetails?.alpha, 0.05);
    assert.equal(highP.statisticalDetails?.pValue, 0.62);
    assert.equal(highP.statisticalDetails?.sampleSize, 45);
    assert.equal(highP.statisticalDetails?.interpretation, 'not_significant_at_alpha');

    const disp = describeAuditorChallenge(highP);
    assert.equal(disp.label, 'Limited Statistical Significance');
    assert.equal(disp.label.includes('_'), false);
    assert.doesNotMatch(disp.label, /high_p_value_noise/i);

    const flagsBorderline = runAuditorCrossChecks({
      plan,
      quantReport: {
        sampleBars: 80,
        stats: {
          sampleSize: 80,
          meanReturnPct: 0.14,
          stdDevPct: 0.9,
          tStatistic: 1.78,
          twoSidedPValue: 0.08,
        } as never,
      },
    });
    const borderline = flagsBorderline.find((f) => f.code === 'inconclusive_statistical_evidence');
    assert.ok(borderline);
    assert.equal(borderline.statisticalDetails?.interpretation, 'inconclusive');
    assert.equal(borderline.userFacingLabel, 'Statistical Evidence Inconclusive');
  });
});

describe('MEVO Batch 4.3 — Prioritized Prompt Construction & Budget Preservation', () => {
  it('places mandatory rules and auditor gate ahead of optional supporting skills and tracks excludedOptionalSkillSections', () => {
    const primary = getSkillById('strategy_research');
    const supA = getSkillById('quantitative_mathematics');
    const supB = getSkillById('multi_timeframe_sessions');
    const auditor = getSkillById('validation_quality_auditor');

    const full = buildCompactGuidanceBlock({
      primarySkill: primary,
      supportingSkills: [supA, supB],
      auditorSkill: auditor,
      actionFastPath: false,
      maxChars: 2100,
      conflictsResolved: ['Kept strategy research offline only.'],
    });
    assert.ok(full.renderedChars <= 2100);
    const idxProcedure = full.block.indexOf('Procedure:');
    const idxRules = full.block.indexOf('Mandatory Rules:');
    const idxAuditor = full.block.indexOf('Quality Auditor Gate');
    const idxSupport = full.block.indexOf('Supporting Skills');
    assert.ok(idxProcedure > 0 && idxRules > idxProcedure && idxAuditor > idxRules);
    if (idxSupport !== -1) {
      assert.ok(idxSupport > idxAuditor, 'Supporting skills must come after mandatory rules and auditor gate');
    }

    // Tight limit omits optional supporting skills cleanly instead of dropping mandatory rules
    const tightLimit = Math.max(full.sectionSizes.primary + full.sectionSizes.auditor + 40, 1200);
    const tight = buildCompactGuidanceBlock({
      primarySkill: primary,
      supportingSkills: [supA, supB],
      auditorSkill: auditor,
      actionFastPath: false,
      maxChars: tightLimit,
      conflictsResolved: [],
    });
    assert.ok(tight.block.includes('Mandatory Rules:'));
    assert.ok(tight.block.includes('Quality Auditor Gate'));
    assert.ok(tight.excludedOptionalSkillSections.length >= 1);
  });
});

describe('MEVO Batch 4.3 — Full Self-Evaluation & End-to-End Server Specialist Alignment', () => {
  it('passes 100% of expanded Batch 4 + 4.3 competency benchmark cases', () => {
    const report = runSkillSystemSelfEvaluation();
    assert.ok(report.totalCases >= 21, `Expected >= 21 cases, got ${report.totalCases}`);
    assert.equal(
      report.passedCases,
      report.totalCases,
      `Failed cases: ${report.results
        .filter((r) => !r.passed)
        .map((r) => `${r.caseId}: ${r.checks.filter((c) => !c.passed).map((c) => c.detail).join(', ')}`)
        .join(' | ')}`
    );
  });

  it('streams reconciled specialistAlignmentStatus=aligned and human-readable auditor challenges from /api/ai/chat', async () => {
    let chart: ChartConfig = {
      id: 'chart_b43_e2e',
      symbol: 'BTCUSDT',
      tf: '1h',
      type: 'candle',
      marketType: 'spot',
      indicators: [{ uid: 'u_ema', id: 'ema', period: 20, color: '#2EC4B6', width: 1.5, visible: true }],
      drawings: [],
      logScale: false,
      autoScale: true,
      showFootprint: false,
    } as unknown as ChartConfig;
    const overlays: OverlayStateSnapshot = { showVP: false, showSessions: false, showDrawings: true, showEvents: false };
    const bars = makeSampleBars(100);
    const adapters: ActionExecutionAdapters = {
      addIndicator: () => undefined,
      updateIndicator: () => undefined,
      toggleIndicator: () => undefined,
      removeIndicator: () => undefined,
      setOverlay: () => undefined,
      addDrawing: () => undefined,
      removeDrawing: () => true,
      deleteLastDrawing: () => undefined,
      clearDrawings: () => undefined,
      changeSymbol: () => undefined,
      changeTimeframe: () => undefined,
      changeChartType: () => undefined,
    };

    const models: ConnectedAiModel[] = SUPPORTED_GEMINI_MODELS.map((m) => ({ ...m, connected: true }));
    const handler = createAiChatHandler({
      createGeminiClient: () => ({
        interactions: {
          create: async (params: Record<string, unknown>) => {
            if (params.stream === false) {
              return {
                output_text: JSON.stringify({
                  primaryIntent: 'analyze',
                  targetObjects: ['ema'],
                  ambiguousReferences: [],
                  requiresToolCall: false,
                  requiresChartMutation: false,
                  shouldClarify: false,
                  confidence: 0.9,
                  reasoningSummary: 'Historical evaluation of indicator setup.',
                }),
              } as never;
            }
            async function* gen(): AsyncIterable<InteractionsStreamEventLike> {
              yield {
                event_type: 'step.delta',
                delta: { type: 'text', text: 'Statistical results are inconclusive at alpha=0.05.' },
              };
              yield { event_type: 'interaction.completed' };
            }
            return gen();
          },
        },
      }) as never,
      discoverConnectedModels: async () => ({ models, error: null }),
      concurrencyGuard: new ConcurrencyGuard(8, 4),
      formatErrorMessage: (e) => ({ status: 500, message: e instanceof Error ? e.message : String(e) }),
    });

    const app = express();
    app.use(express.json({ limit: '4mb' }));
    app.post('/api/ai/chat', handler);
    const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    const bridgedFetch: typeof fetch = (input, init) =>
      fetch(typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : String(input), init);

    try {
      const res = await runIterativeAiTurn({
        prompt: 'Find out whether this indicator setup has worked historically.',
        requestedModel: 'gemini-4-hydrogen',
        history: [],
        conversationId: 'conv_b43',
        requestId: 'req_b43',
        aMsgId: 'amsg_b43',
        initialMemory: createEmptyConversationMemory('conv_b43', { symbol: 'BTCUSDT', tf: '1h' }),
        autoApply: false,
        signal: new AbortController().signal,
        fetchFn: bridgedFetch,
        buildQuantPayload: () => ({
          report: {
            symbol: 'BTCUSDT',
            timeframe: '1h',
            marketType: 'spot',
            sampleBars: 100,
            dataQuality: {
              missingBarsDetected: 0,
              incompleteTrailingBar: false,
              volumeProvenance: 'BINANCE_SPOT_BASE_QUOTE',
              timestampUnit: 'ms',
            },
            stats: {
              sampleSize: 100,
              meanReturnPct: 0.04,
              stdDevPct: 1.0,
              tStatistic: 0.4,
              twoSidedPValue: 0.69,
            },
          },
          telemetry: 'Symbol: BTCUSDT | TF: 1h | ActiveIndicators: ema[uid=u_ema,p=20]',
        }),
        getChart: () => chart,
        getBars: () => bars,
        getOverlays: () => overlays,
        runActionBatch: (items: ActionExecutionItem[]) =>
          executeValidatedActionBatch(
            items,
            { getChart: () => chart, getBars: () => bars, getOverlays: () => overlays, recentRefs: {}, autoApply: false },
            adapters
          ),
      });

      assert.equal(res.skillPlan?.primarySkillId, 'strategy_research');
      assert.equal(res.knowledgeContext?.primarySpecialistId, 'strategy_research_specialist');
      assert.equal(res.knowledgeContext?.specialistAlignmentStatus, 'aligned');
      assert.equal(res.knowledgeContext?.coordinatedWithSkillId, 'strategy_research');

      const highP = res.auditorChallenges?.find((c) => c.code === 'high_p_value_noise');
      assert.ok(highP);
      assert.equal(highP.userFacingLabel, 'Limited Statistical Significance');
      assert.equal(highP.statisticalDetails?.alpha, 0.05);
      assert.equal(highP.statisticalDetails?.pValue, 0.69);
      assert.ok(summarizeSkillPlan(planSkillsForRequest({ prompt: 'Add EMA 20', isActionFastPath: true })).routingConfidence);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
