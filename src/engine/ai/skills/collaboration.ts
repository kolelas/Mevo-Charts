/**
 * MEVO CHARTS AI — Specialist Collaboration, Auditor Cross-Checks & Epistemic Synthesis (Batch 4, Stage F)
 *
 * Bridges deterministic specialist outputs from `src/engine/quant/agents.ts`,
 * Knowledge Centre RAG hits, and runtime tool/feed state into standardized
 * `SpecialistCollaborationPacket` objects + Validation & Quality Auditor cross-checks
 * + strict 6-bucket epistemic separation (`facts`, `directObservations`,
 * `calculatedMetrics`, `interpretations`, `hypotheses`, `unavailableInformation`).
 *
 * Honest Attribution Rule: Explicitly clarifies when outputs were produced by
 * deterministic local engines or single-model synthesis — NEVER claims separate
 * independent AI models collaborated unless separately invoked.
 */

import type { KnowledgeRagPacket } from '../../knowledge/types.ts';
import type { QuantAnalysisReport, SpecialistAgentReport } from '../../../types/mevo.ts';
import { getSkillById } from './registry.ts';
import type {
  AuditorChallengeFlag,
  MevoSkillDefinition,
  SkillExecutionPlan,
  SkillId,
  SpecialistCollaborationPacket,
  SpecialistValidationStatus,
  StructuredEvidenceSynthesis,
} from './types.ts';

export interface SpecialistSynthesisInput {
  plan: SkillExecutionPlan;
  quantReport?: Partial<QuantAnalysisReport> | null;
  ragPacket?: KnowledgeRagPacket | null;
  chartSummary?: {
    symbol?: string;
    timeframe?: string;
    marketType?: string;
    barCount?: number;
    provider?: string;
    feedStatus?: string;
    isDelayedOrEod?: boolean;
    isDemoSample?: boolean;
    orderFlowAvailable?: boolean;
    liveDepthAvailable?: boolean;
    repaintWarnings?: string[];
  };
  toolObservations?: string[];
}

function mapAgentStatusToValidation(
  agentStatus?: SpecialistAgentReport['status']
): SpecialistValidationStatus {
  if (agentStatus === 'VERIFIED') return 'verified';
  if (agentStatus === 'CAUTION') return 'challenged';
  if (agentStatus === 'INSUFFICIENT_DATA') return 'insufficient_data';
  return 'partial';
}

function buildPacketForSkill(
  skill: MevoSkillDefinition,
  input: SpecialistSynthesisInput
): SpecialistCollaborationPacket {
  const report = input.quantReport;
  const matchingAgent = report?.specialists?.find(
    (sp) => sp.agent.toLowerCase() === skill.specialistAgentName.toLowerCase()
  );

  const sourceEvidence: string[] = [];
  const calculationsUsed: string[] = [];
  const findings: string[] = matchingAgent ? [...matchingAgent.findings] : [];
  const limitations: string[] = [...skill.knownLimitations];
  const missingInformation: string[] = [];

  if (matchingAgent && matchingAgent.metrics) {
    for (const [k, v] of Object.entries(matchingAgent.metrics)) {
      if (v !== null && v !== undefined && `${v}`.length > 0) {
        calculationsUsed.push(`${k}=${String(v)}`);
      }
    }
  }

  if (input.ragPacket) {
    const domainHits = input.ragPacket.hits.filter((h) =>
      skill.knowledgeDomains.includes(h.entry.domain)
    );
    for (const hit of domainHits.slice(0, 2)) {
      sourceEvidence.push(`${hit.entry.title} (${hit.sourceTitles.slice(0, 2).join(', ')})`);
    }
  }

  const cs = input.chartSummary;
  const dq = report?.dataQuality;
  const orderFlowAvailable = cs?.orderFlowAvailable ?? dq?.orderFlowAvailable;
  const liveDepthAvailable = cs?.liveDepthAvailable ?? dq?.liveDepthAvailable;
  const isDemoSample = Boolean(
    cs?.isDemoSample ||
      dq?.isDemoSample ||
      String(dq?.volumeProvenance ?? '').toLowerCase().includes('synthetic')
  );
  const repaintWarnings = cs?.repaintWarnings?.length
    ? cs.repaintWarnings
    : (dq?.repaintWarnings ?? []);

  if (cs?.symbol && cs?.timeframe) {
    sourceEvidence.push(`Active feed ${cs.symbol} (${cs.timeframe}, provider=${cs.provider || 'unknown'})`);
  }

  let validationStatus: SpecialistValidationStatus = matchingAgent
    ? mapAgentStatusToValidation(matchingAgent.status)
    : 'partial';

  if (skill.skillId === 'volume_order_flow') {
    const prov = String(dq?.volumeProvenance ?? '').toLowerCase();
    const unavailable =
      orderFlowAvailable === false ||
      prov.includes('unavailable') ||
      prov.includes('synthetic');
    if (unavailable) {
      validationStatus = 'unavailable';
      missingInformation.push(
        'Verified exchange taker buy/sell delta provenance or L2 DOM depth is unavailable on the current feed.'
      );
    } else if (liveDepthAvailable === false) {
      missingInformation.push(
        'Live L2 order-book depth (DOM) is disconnected or unavailable on the current feed.'
      );
    }
  }

  if (skill.skillId === 'multi_asset_market_intelligence' && isDemoSample) {
    validationStatus = 'challenged';
    limitations.push('Active dataset is a deterministic Demo/Sample Preview — not live exchange data.');
  }

  if (skill.skillId === 'indicator_mevo_script_creation' && repaintWarnings.length > 0) {
    validationStatus = 'challenged';
    limitations.push(...repaintWarnings);
  }

  const effectiveBarCount = cs?.barCount ?? report?.sampleBars;
  if (effectiveBarCount === 0) {
    validationStatus = 'insufficient_data';
    missingInformation.push('No OHLCV bars loaded on the active chart.');
  } else if (effectiveBarCount != null && effectiveBarCount > 0 && effectiveBarCount < 30) {
    validationStatus = 'insufficient_data';
    missingInformation.push('Sample window contains fewer than 30 bars.');
  }

  if (findings.length === 0) {
    findings.push(`${skill.name} prepared scope boundaries and tool requirements for this request.`);
  }

  return {
    skillId: skill.skillId,
    skillName: skill.name,
    skillVersion: skill.version,
    analysisPerformed: skill.supportedTasks[0] || skill.description,
    sourceEvidence,
    calculationsUsed,
    findings,
    limitations,
    missingInformation,
    validationStatus,
  };
}

export function runAuditorCrossChecks(
  input: SpecialistSynthesisInput
): AuditorChallengeFlag[] {
  const flags: AuditorChallengeFlag[] = [];
  const report = input.quantReport;
  const dq = report?.dataQuality;
  const cs = input.chartSummary;
  const activated = input.plan.activatedSkillIds;

  const sampleBars = cs?.barCount ?? report?.sampleBars;
  const feedDisconnected = Boolean(
    cs?.feedStatus && /\b(disconnected|unavailable|error|no\s+ohcl?v|no\s+bars)\b/i.test(cs.feedStatus)
  );
  if (sampleBars === 0 || feedDisconnected) {
    flags.push({
      code: 'missing_market_data',
      severity: 'blocker',
      summary: 'No verified OHLCV bars are currently loaded or the active feed is disconnected.',
      affectedSkillIds: activated.filter((id) => id !== 'validation_quality_auditor'),
    });
  } else if (sampleBars != null && sampleBars > 0 && sampleBars < 30) {
    flags.push({
      code: 'insufficient_sample',
      severity: 'warning',
      summary: `Sample count (${sampleBars} bars) is below 30 bars; statistical generalization is weak.`,
      affectedSkillIds: activated.filter((id) => id !== 'validation_quality_auditor'),
    });
  }

  if (dq?.incompleteTrailingBar) {
    flags.push({
      code: 'unclosed_forming_bar',
      severity: 'info',
      summary: 'Trailing bar is still forming (`isClosed=false`); treat unconfirmed breakout/indicator changes on the live candle as provisional.',
      affectedSkillIds: ['chart_intelligence', 'market_structure_price_action', 'multi_timeframe_sessions'].filter((id): id is SkillId =>
        activated.includes(id as SkillId)
      ),
    });
  }

  if ((dq?.missingBarsDetected ?? 0) > 0) {
    flags.push({
      code: 'missing_bar_gaps',
      severity: 'warning',
      summary: `Detected ${dq?.missingBarsDetected} missing base-bar intervals; structure and volatility calculations span discontinuous gaps.`,
      affectedSkillIds: ['chart_intelligence', 'quantitative_mathematics'],
    });
  }

  const provStr = String(dq?.volumeProvenance ?? '').toLowerCase();
  const orderFlowAvailable = cs?.orderFlowAvailable ?? dq?.orderFlowAvailable;
  const liveDepthAvailable = cs?.liveDepthAvailable ?? dq?.liveDepthAvailable;
  const flowSkillActive = activated.includes('volume_order_flow');

  if (
    orderFlowAvailable === false ||
    provStr.includes('unavailable') ||
    provStr.includes('tick')
  ) {
    flags.push({
      code: 'unavailable_order_flow',
      severity: flowSkillActive ? 'blocker' : 'warning',
      summary: 'Centralized exchange taker delta / order-flow provenance is unavailable on this asset or window; CVD and footprint claims are blocked.',
      affectedSkillIds: ['volume_order_flow'],
    });
  }

  if (liveDepthAvailable === false) {
    flags.push({
      code: 'unavailable_l2_depth',
      severity: flowSkillActive ? 'blocker' : 'info',
      summary: 'Live L2 order-book depth (DOM) is disconnected or unavailable; resting bid/ask wall claims cannot be verified.',
      affectedSkillIds: ['volume_order_flow'],
    });
  }

  const isDemoSample = Boolean(cs?.isDemoSample || dq?.isDemoSample || provStr.includes('synthetic'));
  if (isDemoSample) {
    flags.push({
      code: 'synthetic_or_demo_data',
      severity: 'warning',
      summary: 'Active data includes deterministic Demo/Sample Preview or synthetic volume; never cite as live empirical market performance.',
      affectedSkillIds: ['multi_asset_market_intelligence', 'strategy_research', 'volume_order_flow'],
    });
  }

  const isDelayedOrEod = Boolean(cs?.isDelayedOrEod || dq?.isDelayedOrEod);
  if (isDelayedOrEod) {
    flags.push({
      code: 'delayed_or_eod_feed',
      severity: 'info',
      summary: 'Provider cadence is Delayed or End-of-Day; do not label prices as Live real-time streaming.',
      affectedSkillIds: ['multi_asset_market_intelligence', 'multi_timeframe_sessions'],
    });
  }

  if (
    report?.stats?.twoSidedPValue != null &&
    Number.isFinite(report.stats.twoSidedPValue) &&
    report.stats.twoSidedPValue > 0.1
  ) {
    flags.push({
      code: 'high_p_value_noise',
      severity: 'warning',
      summary: `Measured return p-value (${report.stats.twoSidedPValue.toFixed(3)}) exceeds 0.10; edge is indistinguishable from sampling noise.`,
      affectedSkillIds: ['quantitative_mathematics', 'strategy_research'],
    });
  }

  if (report?.backtest) {
    const bt = report.backtest;
    const oosTrades = bt.outOfSample?.trades ?? 0;
    const inSharpe = bt.inSample?.sharpeApprox;
    const oosSharpe = bt.outOfSample?.sharpeApprox;
    if (oosTrades > 0 && oosTrades < 15) {
      flags.push({
        code: 'insufficient_sample',
        severity: 'warning',
        summary: `Out-of-sample backtest closed only ${oosTrades} trades (< 15 minimum); performance statistics are unreliable.`,
        affectedSkillIds: ['strategy_research', 'quantitative_mathematics'],
      });
    }
    if (
      bt.isOverfitRisk ||
      (oosSharpe != null &&
        inSharpe != null &&
        inSharpe > 0.5 &&
        oosSharpe < inSharpe * 0.45)
    ) {
      flags.push({
        code: 'overfitting_or_cliff_risk',
        severity: 'warning',
        summary: `Out-of-sample Sharpe (${oosSharpe != null ? oosSharpe.toFixed(2) : 'N/A'}) decayed or triggered overfit risk vs in-sample (${inSharpe != null ? inSharpe.toFixed(2) : 'N/A'}).`,
        affectedSkillIds: ['strategy_research'],
      });
    }
  }

  const repaintWarnings = cs?.repaintWarnings?.length
    ? cs.repaintWarnings
    : (dq?.repaintWarnings ?? []);
  if (repaintWarnings.length > 0) {
    flags.push({
      code: 'anti_repainting_violation',
      severity: 'blocker',
      summary: `Repainting or lookahead violation flagged: ${repaintWarnings.join('; ')}`,
      affectedSkillIds: ['indicator_mevo_script_creation'],
    });
  }

  const hasBacktestLookahead = Boolean(report?.backtest?.hasLookaheadBias || dq?.hasLookaheadBias);
  const kernelPatterns = report?.stats?.mlClustering?.patterns ?? [];
  if (hasBacktestLookahead) {
    flags.push({
      code: 'retrospective_kernel_lookahead',
      severity: 'blocker',
      summary: 'Lookahead / non-causal indexing detected in strategy backtest or active script; results cannot be trusted.',
      affectedSkillIds: ['strategy_research', 'indicator_mevo_script_creation', 'quantitative_mathematics'],
    });
  } else if (kernelPatterns.length > 0) {
    flags.push({
      code: 'retrospective_kernel_lookahead',
      severity: 'info',
      summary: `NBER W7613 kernel smoother detected ${kernelPatterns.length} retrospective formation(s); treat strictly as historical descriptive classification rather than causal live entry signals.`,
      affectedSkillIds: ['quantitative_mathematics', 'market_structure_price_action'],
    });
  }

  if (report?.validationChallenges?.length) {
    for (const ch of report.validationChallenges.slice(0, 4)) {
      if (!flags.some((f) => f.summary.includes(ch.slice(0, 24)))) {
        flags.push({
          code: 'contradictory_signals',
          severity: 'info',
          summary: ch,
          affectedSkillIds: [input.plan.primarySkill.skillId],
        });
      }
    }
  }

  return flags;
}

export function synthesizeSpecialistEvidence(
  input: SpecialistSynthesisInput
): StructuredEvidenceSynthesis {
  const skillsToRun: MevoSkillDefinition[] = [
    input.plan.primarySkill,
    ...input.plan.supportingSkills,
    ...(input.plan.auditorSkill ? [input.plan.auditorSkill] : []),
  ];

  const specialistPackets = skillsToRun.map((s) => buildPacketForSkill(s, input));
  const auditorChallenges = runAuditorCrossChecks(input);

  const facts: string[] = [];
  const directObservations: string[] = [];
  const calculatedMetrics: string[] = [];
  const interpretations: string[] = [];
  const hypotheses: string[] = [];
  const unavailableInformation: string[] = [];

  if (input.ragPacket) {
    for (const cite of input.ragPacket.citations.slice(0, 3)) {
      facts.push(
        `Knowledge spec "${cite.title}" verified via ${cite.sourceNames.slice(0, 2).join(', ')}.`
      );
    }
  }

  const cs = input.chartSummary;
  const dq = input.quantReport?.dataQuality;
  const provLower = String(dq?.volumeProvenance ?? '').toLowerCase();
  const isDemoOrSynthetic = Boolean(
    cs?.isDemoSample || dq?.isDemoSample || provLower.includes('synthetic')
  );
  const sampleBars = cs?.barCount ?? input.quantReport?.sampleBars;

  if (cs?.symbol) {
    const demoTag = isDemoOrSynthetic ? ' [DEMO/SYNTHETIC PREVIEW — non-live]' : '';
    directObservations.push(
      `Chart loaded: ${cs.symbol} (${cs.timeframe || 'unknown TF'}, ${sampleBars ?? 0} bars, provider=${cs.provider || 'unknown'})${demoTag}.`
    );
  }
  for (const obs of input.toolObservations ?? []) {
    directObservations.push(obs);
  }

  for (const pkt of specialistPackets) {
    if (pkt.calculationsUsed.length > 0) {
      calculatedMetrics.push(`${pkt.skillName}: ${pkt.calculationsUsed.slice(0, 5).join(', ')}`);
    }
    if (pkt.skillId !== 'validation_quality_auditor') {
      interpretations.push(`${pkt.skillName}: ${pkt.findings[0]}`);
    }
    for (const miss of pkt.missingInformation) {
      unavailableInformation.push(miss);
    }
  }

  for (const flag of auditorChallenges) {
    if (
      flag.code === 'unavailable_order_flow' ||
      flag.code === 'unavailable_l2_depth' ||
      flag.code === 'missing_market_data' ||
      flag.code === 'anti_repainting_violation' ||
      (flag.code === 'retrospective_kernel_lookahead' && flag.severity === 'blocker')
    ) {
      unavailableInformation.push(flag.summary);
    }
    if (flag.code === 'unclosed_forming_bar' || flag.code === 'retrospective_kernel_lookahead') {
      hypotheses.push(flag.summary);
    }
  }

  if (hypotheses.length === 0) {
    hypotheses.push(
      'Forward continuation, breakout sustainability, and strategy out-of-sample persistence remain unverified future hypotheses.'
    );
  }

  // Stage 4 Evidence Precedence:
  // Empirical / causality / missing-data blockers ALWAYS override RAG theoretical support.
  const ragLevel = input.ragPacket?.evidenceAssessment.level ?? null;
  const hasBlocker = auditorChallenges.some((c) => c.severity === 'blocker');
  const warningCount = auditorChallenges.filter((c) => c.severity === 'warning').length;
  const hasWarning = warningCount > 0;

  let evidenceSupportLevel: StructuredEvidenceSynthesis['evidenceSupportLevel'];
  if (hasBlocker) {
    evidenceSupportLevel = 'Unsupported or unavailable';
  } else if (isDemoOrSynthetic || hasWarning) {
    if (ragLevel === 'Interpretative') {
      evidenceSupportLevel = 'Interpretative';
    } else if (!ragLevel && warningCount >= 3) {
      evidenceSupportLevel = 'Interpretative';
    } else {
      evidenceSupportLevel = 'Partially supported';
    }
  } else if (ragLevel) {
    evidenceSupportLevel = ragLevel;
  } else if (input.quantReport && (sampleBars ?? 0) >= 30) {
    evidenceSupportLevel = 'Partially supported';
  } else {
    evidenceSupportLevel = 'Interpretative';
  }

  return {
    planId: input.plan.planId,
    primarySkillId: input.plan.primarySkill.skillId,
    evidenceSupportLevel,
    specialistPackets,
    auditorChallenges,
    facts: Array.from(new Set(facts)),
    directObservations: Array.from(new Set(directObservations)),
    calculatedMetrics: Array.from(new Set(calculatedMetrics)),
    interpretations: Array.from(new Set(interpretations)),
    hypotheses: Array.from(new Set(hypotheses)),
    unavailableInformation: Array.from(new Set(unavailableInformation)),
    methodologyNote: `Synthesized using deterministic MEVO specialist engines and single-model reasoning under Skill Registry v${getSkillById(input.plan.primarySkill.skillId).version}; no separate independent AI models were fabricated or invoked.`,
  };
}
