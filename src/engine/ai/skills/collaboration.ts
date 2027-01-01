/**
 * MEVO CHARTS AI — Specialist Collaboration, Auditor Cross-Checks & Epistemic Synthesis (Batch 4.3)
 *
 * Bridges deterministic specialist outputs from `src/engine/quant/agents.ts`,
 * Knowledge Centre RAG hits, and runtime tool/feed state into standardized
 * `SpecialistCollaborationPacket` objects + Validation & Quality Auditor cross-checks
 * + strict 6-bucket epistemic separation (`facts`, `directObservations`,
 * `calculatedMetrics`, `interpretations`, `hypotheses`, `unavailableInformation`).
 *
 * Key Batch 4.3 fixes:
 *  - Stable `specialistId` matching (replaces broken display-string matching).
 *  - Explicit shared-evidence attribution when multiple skills read one engine report.
 *  - Truthful execution states (`configured_not_executed` instead of fake `'partial'`).
 *  - Statistically rigorous auditor language referencing predeclared alpha (0.05),
 *    sample size, effect size, test statistic, and non-conclusive caveats.
 *  - Human-readable UI labels & explanations via `describeAuditorChallenge()`.
 */

import type { KnowledgeRagPacket } from '../../knowledge/types.ts';
import type { QuantAnalysisReport, SpecialistAgentReport } from '../../../types/mevo.ts';
import { isExecutedSkillState } from './readiness.ts';
import { getSkillById } from './registry.ts';
import type {
  AuditorChallengeFlag,
  MevoSkillDefinition,
  SkillExecutionPlan,
  SkillId,
  SpecialistCollaborationPacket,
  SpecialistConflict,
  SpecialistEngineId,
  SpecialistExecutionState,
  SpecialistValidationStatus,
  StatisticalAuditDetails,
  StructuredEvidenceSynthesis,
} from './types.ts';

export const DEFAULT_SIGNIFICANCE_ALPHA = 0.05;

/**
 * Legacy fallback mapping for older serialized `SpecialistAgentReport` payloads
 * that omitted `specialistId`. Maps ONLY exact canonical `agents.ts` identifiers —
 * NEVER matches against `skill.specialistAgentName` display strings.
 */
const CANONICAL_AGENT_LABEL_TO_ID: Readonly<Record<string, SpecialistEngineId>> = {
  'Chart Intelligence': 'chart_intelligence_engine',
  'Market Structure': 'market_structure_engine',
  'Order Flow & Volume': 'order_flow_engine',
  'Indicator Engineering': 'indicator_engineering_engine',
  'Strategy Research': 'strategy_research_engine',
  'Quantitative Mathematics': 'quantitative_math_engine',
  'Chart Rendering': 'chart_rendering_engine',
  'Validation & Quality': 'validation_quality_auditor_engine',
};

/**
 * Canonical owner skill ID for each shared specialist engine so secondary skills
 * reading the same report are explicitly attributed as shared evidence.
 */
const ENGINE_PRIMARY_OWNER_SKILL: Readonly<Record<SpecialistEngineId, SkillId>> = {
  chart_intelligence_engine: 'chart_intelligence',
  market_structure_engine: 'market_structure_price_action',
  order_flow_engine: 'volume_order_flow',
  indicator_engineering_engine: 'technical_indicator_engineering',
  strategy_research_engine: 'strategy_research',
  quantitative_math_engine: 'quantitative_mathematics',
  chart_rendering_engine: 'chart_visualization_rendering',
  validation_quality_auditor_engine: 'validation_quality_auditor',
  alerts_monitoring_engine: 'alerts_monitoring',
  scanner_discovery_engine: 'market_scanner_discovery',
  journal_attribution_engine: 'journal_research_attribution',
  macro_fundamentals_engine: 'macro_calendar_fundamentals',
  workspace_settings_engine: 'workspace_settings_docking',
  terminal_engineering_engine: 'mevo_software_engineering',
  replay_intelligence_engine: 'market_replay_intelligence',
};

export interface AuditorChallengeDisplayInfo {
  label: string;
  explanation: string;
}

export const AUDITOR_CHALLENGE_DISPLAY_MAP: Readonly<Record<string, AuditorChallengeDisplayInfo>> = {
  high_p_value_noise: {
    label: 'Limited Statistical Significance',
    explanation:
      'Observed sample returns did not cross the predeclared significance threshold (α = 0.05). Absence of statistical significance does not prove no effect exists—check sample size, power, autocorrelation, and out-of-sample tests.',
  },
  inconclusive_statistical_evidence: {
    label: 'Statistical Evidence Inconclusive',
    explanation:
      'Key statistical diagnostics (or sufficient sample power) are borderline or missing, so no definitive claim can be made about whether an observed tendency is real.',
  },
  insufficient_sample: {
    label: 'Small Sample Size',
    explanation:
      'Too few bars or closed out-of-sample trades are available for reliable statistical generalization.',
  },
  unclosed_forming_bar: {
    label: 'Live Candle Still Forming',
    explanation:
      'The rightmost candle has not closed yet, so signals on it may change before bar close.',
  },
  missing_bar_gaps: {
    label: 'Data Gaps Detected',
    explanation:
      'One or more expected bar intervals are missing, which can distort indicator and volatility calculations.',
  },
  unavailable_order_flow: {
    label: 'Order Flow Unavailable',
    explanation:
      'Verified exchange taker buy/sell delta is unavailable on this asset or data feed; CVD and footprint claims are disabled.',
  },
  unavailable_l2_depth: {
    label: 'Order Book Depth Unavailable',
    explanation:
      'Live L2 order-book depth is disconnected or unavailable, so resting bid/ask walls cannot be verified.',
  },
  synthetic_or_demo_data: {
    label: 'Demo / Sample Data',
    explanation:
      'This series uses synthetic or sample preview data rather than live market feeds.',
  },
  delayed_or_eod_feed: {
    label: 'Delayed / End-of-Day Feed',
    explanation:
      'Quotes are delayed or end-of-day rather than real-time streaming.',
  },
  overfitting_or_cliff_risk: {
    label: 'Out-of-Sample Degradation Risk',
    explanation:
      'Out-of-sample results weakened relative to in-sample performance, indicating possible overfitting or regime shift.',
  },
  anti_repainting_violation: {
    label: 'Lookahead / Repainting Risk',
    explanation:
      'A script or calculation references future/unconfirmed data that would not be available in real time.',
  },
  retrospective_kernel_lookahead: {
    label: 'Retrospective Smoothing Caveat',
    explanation:
      'Pattern smoothing uses historical context across bars and should be interpreted descriptively rather than as a live causal entry signal.',
  },
  missing_market_data: {
    label: 'Market Data Missing',
    explanation:
      'No verified OHLCV bars are currently loaded or the data feed is disconnected.',
  },
  contradictory_signals: {
    label: 'Cross-Check Caution',
    explanation:
      'Active indicators or validation checks flagged conflicting signals or caveats to review.',
  },
};

export function describeAuditorChallenge(flag: {
  code: string;
  summary: string;
  severity: 'info' | 'warning' | 'blocker';
  userFacingLabel?: string;
  userFacingExplanation?: string;
}): {
  label: string;
  explanation: string;
  severityLabel: string;
} {
  const mapped = AUDITOR_CHALLENGE_DISPLAY_MAP[flag.code];
  return {
    label: flag.userFacingLabel || mapped?.label || flag.code.replace(/_/g, ' '),
    explanation: flag.userFacingExplanation || mapped?.explanation || flag.summary,
    severityLabel:
      flag.severity === 'blocker'
        ? 'Blocked'
        : flag.severity === 'warning'
          ? 'Audit Caution'
          : 'Audit Note',
  };
}

export function resolveSpecialistEngineId(
  report: Pick<SpecialistAgentReport, 'specialistId' | 'agent'>
): SpecialistEngineId | undefined {
  if (report.specialistId && report.specialistId in ENGINE_PRIMARY_OWNER_SKILL) {
    return report.specialistId as SpecialistEngineId;
  }
  return CANONICAL_AGENT_LABEL_TO_ID[report.agent];
}

export interface SpecialistSynthesisInput {
  plan: SkillExecutionPlan;
  quantReport?: Partial<QuantAnalysisReport> | null;
  ragPacket?: KnowledgeRagPacket | null;
  significanceAlpha?: number;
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
  return 'not_executed';
}

function mapAgentStatusToExecutionState(
  agentStatus?: SpecialistAgentReport['status']
): SpecialistExecutionState {
  if (agentStatus === 'VERIFIED') return 'validated_deterministic';
  if (agentStatus === 'CAUTION') return 'challenged';
  if (agentStatus === 'INSUFFICIENT_DATA') return 'insufficient_data';
  return 'configured_not_executed';
}

function buildPacketForSkill(
  skill: MevoSkillDefinition,
  input: SpecialistSynthesisInput
): SpecialistCollaborationPacket {
  const report = input.quantReport;
  const targetEngineId = skill.specialistId;
  const matchingAgent = targetEngineId
    ? report?.specialists?.find((sp) => resolveSpecialistEngineId(sp) === targetEngineId)
    : undefined;

  const isSharedEvidence = Boolean(
    matchingAgent &&
      targetEngineId &&
      ENGINE_PRIMARY_OWNER_SKILL[targetEngineId] !== skill.skillId
  );

  const evidenceNote =
    matchingAgent && isSharedEvidence && targetEngineId
      ? `Shared deterministic report from "${targetEngineId}" (primary owner: ${ENGINE_PRIMARY_OWNER_SKILL[targetEngineId]}).`
      : matchingAgent && targetEngineId
        ? `Direct deterministic report from "${targetEngineId}".`
        : 'No matching deterministic specialist report was executed for this turn.';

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
    sourceEvidence.push(
      `Active feed ${cs.symbol} (${cs.timeframe}, provider=${cs.provider || 'unknown'})`
    );
  }

  let validationStatus: SpecialistValidationStatus = matchingAgent
    ? mapAgentStatusToValidation(matchingAgent.status)
    : 'not_executed';
  let executionState: SpecialistExecutionState = matchingAgent
    ? mapAgentStatusToExecutionState(matchingAgent.status)
    : 'configured_not_executed';

  if (skill.skillId === 'volume_order_flow') {
    const prov = String(dq?.volumeProvenance ?? '').toLowerCase();
    const unavailable =
      orderFlowAvailable === false ||
      prov.includes('unavailable') ||
      prov.includes('synthetic');
    if (unavailable) {
      validationStatus = 'unavailable';
      executionState = 'unavailable';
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
    executionState = 'challenged';
    limitations.push('Active dataset is a deterministic Demo/Sample Preview — not live exchange data.');
  }

  if (skill.skillId === 'indicator_mevo_script_creation' && repaintWarnings.length > 0) {
    validationStatus = 'challenged';
    executionState = 'challenged';
    limitations.push(...repaintWarnings);
  }

  const effectiveBarCount = cs?.barCount ?? report?.sampleBars;
  if (effectiveBarCount === 0) {
    validationStatus = 'insufficient_data';
    executionState = 'awaiting_input';
    missingInformation.push('No OHLCV bars loaded on the active chart.');
  } else if (effectiveBarCount != null && effectiveBarCount > 0 && effectiveBarCount < 30) {
    validationStatus = 'insufficient_data';
    executionState = 'insufficient_data';
    missingInformation.push('Sample window contains fewer than 30 bars.');
  }

  if (findings.length === 0) {
    findings.push(
      matchingAgent
        ? `${skill.name} attached deterministic report with no discrete finding strings.`
        : `${skill.name} is configured and prepared scope boundaries; no dedicated engine report ran for this turn.`
    );
  }

  return {
    skillId: skill.skillId,
    skillName: skill.name,
    skillVersion: skill.version,
    specialistId: targetEngineId,
    originatingSpecialistId: matchingAgent ? targetEngineId : undefined,
    isSharedEvidence,
    evidenceNote,
    executionState,
    analysisPerformed: matchingAgent
      ? skill.supportedTasks[0] || skill.description
      : `Configured scope & tool boundary guidance (${skill.name}); deterministic engine report not attached.`,
    sourceEvidence,
    calculationsUsed,
    findings,
    limitations,
    missingInformation,
    validationStatus,
  };
}

function buildRigorousStatAuditFlag(
  stats: NonNullable<QuantAnalysisReport['stats']>,
  alpha: number
): AuditorChallengeFlag | null {
  const pVal = stats.twoSidedPValue;
  const sampleSize = stats.sampleSize;
  const effectSize = stats.meanReturnPct;
  const tStat = stats.tStatistic;

  const missingCoreDiagnostics: string[] = [];
  if (sampleSize == null || !Number.isFinite(sampleSize) || sampleSize <= 0) {
    missingCoreDiagnostics.push('sample size (N)');
  }
  if (tStat == null || !Number.isFinite(tStat)) {
    missingCoreDiagnostics.push('t-statistic');
  }
  if (effectSize == null || !Number.isFinite(effectSize)) {
    missingCoreDiagnostics.push('effect size (mean return)');
  }

  if (pVal == null || !Number.isFinite(pVal)) {
    if (sampleSize != null && sampleSize > 0 && sampleSize < 30) {
      return {
        code: 'inconclusive_statistical_evidence',
        severity: 'info',
        summary: `Statistical hypothesis test is inconclusive: p-value unavailable (N=${sampleSize}, missing ${missingCoreDiagnostics.join(', ') || 'test output'}).`,
        userFacingLabel: 'Statistical Evidence Inconclusive',
        userFacingExplanation:
          'Hypothesis-test diagnostics are incomplete or sample size is too small to judge whether observed returns differ from zero.',
        statisticalDetails: {
          testMethod: 'two-sided Student-t test on bar returns',
          alpha,
          sampleSize,
          effectSize: effectSize ?? undefined,
          statistic: tStat ?? undefined,
          interpretation: 'inconclusive',
          caveats: [
            'Missing p-value or required test diagnostics.',
            'Confidence interval and statistical power were not computed.',
          ],
        },
        affectedSkillIds: ['quantitative_mathematics', 'strategy_research'],
      };
    }
    return null;
  }

  const caveats: string[] = [
    'Failure to reject the null hypothesis does not prove that no effect exists.',
    'Single-window bar-return tests do not adjust for multiple hypothesis testing, serial autocorrelation, or regime shifts.',
  ];
  if (sampleSize != null && sampleSize < 60) {
    caveats.push(`Low statistical power risk at N=${sampleSize} observations; small real effects are easy to miss.`);
  }
  caveats.push('No confidence interval or independent-observation count adjustment is computed in this summary.');

  if (pVal > 0.1) {
    const details: StatisticalAuditDetails = {
      testMethod: 'two-sided Student-t test on bar returns',
      alpha,
      pValue: pVal,
      ...(sampleSize != null ? { sampleSize } : {}),
      ...(effectSize != null && Number.isFinite(effectSize) ? { effectSize } : {}),
      ...(tStat != null && Number.isFinite(tStat) ? { statistic: tStat } : {}),
      interpretation: 'not_significant_at_alpha',
      caveats,
    };
    const metaParts = [
      `p=${pVal.toFixed(3)}`,
      `α=${alpha.toFixed(2)}`,
      sampleSize != null ? `N=${sampleSize}` : null,
      effectSize != null && Number.isFinite(effectSize) ? `mean=${effectSize.toFixed(4)}%` : null,
      tStat != null && Number.isFinite(tStat) ? `t=${tStat.toFixed(2)}` : null,
    ].filter(Boolean);

    return {
      code: 'high_p_value_noise',
      severity: 'warning',
      summary: `Two-sided Student-t test did not reach significance (${metaParts.join(', ')}). Absence of significance does not prove no effect exists; evaluate power, confidence intervals, autocorrelation, multiple testing, and out-of-sample stability.`,
      userFacingLabel: 'Limited Statistical Significance',
      userFacingExplanation: `In the inspected window (${metaParts.join(', ')}), mean bar returns were not statistically distinguishable from zero at α=${alpha.toFixed(2)}. This is inconclusive rather than proof of zero edge—small samples and noisy regimes can mask modest effects.`,
      statisticalDetails: details,
      affectedSkillIds: ['quantitative_mathematics', 'strategy_research'],
    };
  }

  if (pVal > alpha) {
    const details: StatisticalAuditDetails = {
      testMethod: 'two-sided Student-t test on bar returns',
      alpha,
      pValue: pVal,
      ...(sampleSize != null ? { sampleSize } : {}),
      ...(effectSize != null && Number.isFinite(effectSize) ? { effectSize } : {}),
      ...(tStat != null && Number.isFinite(tStat) ? { statistic: tStat } : {}),
      interpretation: 'inconclusive',
      caveats,
    };
    return {
      code: 'inconclusive_statistical_evidence',
      severity: 'info',
      summary: `Borderline two-sided Student-t result (p=${pVal.toFixed(3)} vs predeclared α=${alpha.toFixed(2)}, N=${sampleSize ?? 'N/A'}); evidence is inconclusive—verify effect size, power, autocorrelation, and out-of-sample persistence.`,
      userFacingLabel: 'Statistical Evidence Inconclusive',
      userFacingExplanation: `The test result (p=${pVal.toFixed(3)}) sits above α=${alpha.toFixed(2)} but below 0.10. Treat the evidence as inconclusive rather than confirmed or disproven.`,
      statisticalDetails: details,
      affectedSkillIds: ['quantitative_mathematics', 'strategy_research'],
    };
  }

  return null;
}

export function runAuditorCrossChecks(
  input: SpecialistSynthesisInput
): AuditorChallengeFlag[] {
  const flags: AuditorChallengeFlag[] = [];
  const report = input.quantReport;
  const dq = report?.dataQuality;
  const cs = input.chartSummary;
  const activated = input.plan.activatedSkillIds;
  const alpha =
    input.significanceAlpha != null &&
    Number.isFinite(input.significanceAlpha) &&
    input.significanceAlpha > 0 &&
    input.significanceAlpha < 0.5
      ? input.significanceAlpha
      : DEFAULT_SIGNIFICANCE_ALPHA;

  const pushFlag = (flag: Omit<AuditorChallengeFlag, 'userFacingLabel' | 'userFacingExplanation'> & Partial<Pick<AuditorChallengeFlag, 'userFacingLabel' | 'userFacingExplanation'>>) => {
    const disp = describeAuditorChallenge(flag);
    flags.push({
      ...flag,
      userFacingLabel: flag.userFacingLabel || disp.label,
      userFacingExplanation: flag.userFacingExplanation || disp.explanation,
    });
  };

  const sampleBars = cs?.barCount ?? report?.sampleBars;
  const feedDisconnected = Boolean(
    cs?.feedStatus && /\b(disconnected|unavailable|error|no\s+ohcl?v|no\s+bars)\b/i.test(cs.feedStatus)
  );
  if (sampleBars === 0 || feedDisconnected) {
    pushFlag({
      code: 'missing_market_data',
      severity: 'blocker',
      summary: 'No verified OHLCV bars are currently loaded or the active feed is disconnected.',
      affectedSkillIds: activated.filter((id) => id !== 'validation_quality_auditor'),
    });
  } else if (sampleBars != null && sampleBars > 0 && sampleBars < 30) {
    pushFlag({
      code: 'insufficient_sample',
      severity: 'warning',
      summary: `Sample count (${sampleBars} bars) is below 30 bars; statistical power and generalization are weak.`,
      affectedSkillIds: activated.filter((id) => id !== 'validation_quality_auditor'),
    });
  }

  if (dq?.incompleteTrailingBar) {
    pushFlag({
      code: 'unclosed_forming_bar',
      severity: 'info',
      summary: 'Trailing bar is still forming (`isClosed=false`); treat unconfirmed breakout or indicator shifts on the live candle as provisional.',
      affectedSkillIds: ['chart_intelligence', 'market_structure_price_action', 'multi_timeframe_sessions'].filter((id): id is SkillId =>
        activated.includes(id as SkillId)
      ),
    });
  }

  if ((dq?.missingBarsDetected ?? 0) > 0) {
    pushFlag({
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
    pushFlag({
      code: 'unavailable_order_flow',
      severity: flowSkillActive ? 'blocker' : 'warning',
      summary: 'Centralized exchange taker delta / order-flow provenance is unavailable on this asset or window; CVD and footprint claims are blocked.',
      affectedSkillIds: ['volume_order_flow'],
    });
  }

  if (liveDepthAvailable === false) {
    pushFlag({
      code: 'unavailable_l2_depth',
      severity: flowSkillActive ? 'blocker' : 'info',
      summary: 'Live L2 order-book depth (DOM) is disconnected or unavailable; resting bid/ask wall claims cannot be verified.',
      affectedSkillIds: ['volume_order_flow'],
    });
  }

  const isDemoSample = Boolean(cs?.isDemoSample || dq?.isDemoSample || provStr.includes('synthetic'));
  if (isDemoSample) {
    pushFlag({
      code: 'synthetic_or_demo_data',
      severity: 'warning',
      summary: 'Active data includes deterministic Demo/Sample Preview or synthetic volume; never cite as live empirical market performance.',
      affectedSkillIds: ['multi_asset_market_intelligence', 'strategy_research', 'volume_order_flow'],
    });
  }

  const isDelayedOrEod = Boolean(cs?.isDelayedOrEod || dq?.isDelayedOrEod);
  if (isDelayedOrEod) {
    pushFlag({
      code: 'delayed_or_eod_feed',
      severity: 'info',
      summary: 'Provider cadence is Delayed or End-of-Day; do not label prices as Live real-time streaming.',
      affectedSkillIds: ['multi_asset_market_intelligence', 'multi_timeframe_sessions'],
    });
  }

  if (report?.stats) {
    const statFlag = buildRigorousStatAuditFlag(report.stats, alpha);
    if (statFlag) flags.push(statFlag);
  }

  if (report?.backtest) {
    const bt = report.backtest;
    const oosTrades = bt.outOfSample?.trades ?? 0;
    const inSharpe = bt.inSample?.sharpeApprox;
    const oosSharpe = bt.outOfSample?.sharpeApprox;
    if (oosTrades > 0 && oosTrades < 15) {
      pushFlag({
        code: 'insufficient_sample',
        severity: 'warning',
        summary: `Out-of-sample backtest closed only ${oosTrades} trades (< 15 minimum heuristic); estimates carry wide uncertainty and should not be treated as conclusive.`,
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
      pushFlag({
        code: 'overfitting_or_cliff_risk',
        severity: 'warning',
        summary: `Out-of-sample Sharpe (${oosSharpe != null ? oosSharpe.toFixed(2) : 'N/A'}) weakened relative to in-sample (${inSharpe != null ? inSharpe.toFixed(2) : 'N/A'}); review parameter stability, sample size, and regime shifts for overfitting risk.`,
        affectedSkillIds: ['strategy_research'],
      });
    }
  }

  const repaintWarnings = cs?.repaintWarnings?.length
    ? cs.repaintWarnings
    : (dq?.repaintWarnings ?? []);
  if (repaintWarnings.length > 0) {
    pushFlag({
      code: 'anti_repainting_violation',
      severity: 'blocker',
      summary: `Repainting or lookahead violation flagged: ${repaintWarnings.join('; ')}`,
      affectedSkillIds: ['indicator_mevo_script_creation'],
    });
  }

  const hasBacktestLookahead = Boolean(report?.backtest?.hasLookaheadBias || dq?.hasLookaheadBias);
  const kernelPatterns = report?.stats?.mlClustering?.patterns ?? [];
  if (hasBacktestLookahead) {
    pushFlag({
      code: 'retrospective_kernel_lookahead',
      severity: 'blocker',
      summary: 'Lookahead / non-causal indexing detected in strategy backtest or active script; historical results are invalid for real-time evaluation.',
      affectedSkillIds: ['strategy_research', 'indicator_mevo_script_creation', 'quantitative_mathematics'],
    });
  } else if (kernelPatterns.length > 0) {
    pushFlag({
      code: 'retrospective_kernel_lookahead',
      severity: 'info',
      summary: `NBER W7613 kernel smoother detected ${kernelPatterns.length} retrospective formation(s); treat strictly as historical descriptive classification rather than causal live entry signals.`,
      affectedSkillIds: ['quantitative_mathematics', 'market_structure_price_action'],
    });
  }

  if (report?.validationChallenges?.length) {
    for (const ch of report.validationChallenges.slice(0, 4)) {
      if (!flags.some((f) => f.summary.includes(ch.slice(0, 24)))) {
        pushFlag({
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

/**
 * Detects substantive disagreements across deterministic specialist findings and stats
 * (e.g. bullish trend vs cooling momentum, breakout vs weak volume/unavailable flow,
 * detected pattern vs non-significant t-test, strong IS vs degraded OOS backtest).
 */
export function detectSpecialistConflicts(
  packets: readonly SpecialistCollaborationPacket[],
  quantReport?: Partial<QuantAnalysisReport> | null
): SpecialistConflict[] {
  const conflicts: SpecialistConflict[] = [];
  const joinedBySkill = (id: SkillId, engineId?: SpecialistEngineId): string => {
    const parts: string[] = [];
    const p = packets.find((x) => x.skillId === id);
    if (p) parts.push(...p.findings);
    if (engineId && quantReport?.specialists?.length) {
      for (const sp of quantReport.specialists) {
        if (resolveSpecialistEngineId(sp) === engineId) {
          parts.push(...sp.findings);
        }
      }
    }
    return parts.join(' ').toLowerCase();
  };

  const chartText = joinedBySkill('chart_intelligence', 'chart_intelligence_engine');
  const structureText = joinedBySkill('market_structure_price_action', 'market_structure_engine');
  const indText = joinedBySkill('technical_indicator_engineering', 'indicator_engineering_engine');
  const flowText = joinedBySkill('volume_order_flow', 'order_flow_engine');
  const trendText = `${chartText} ${structureText}`;

  const bullishTrend = /\b(uptrend|bullish|higher highs|above ema|positive slope|breakout\s+up)\b/i.test(trendText);
  const bearishTrend = /\b(downtrend|bearish|lower lows|below ema|negative slope|breakdown)\b/i.test(trendText);
  const bearishMomentum = /\b(bearish\s+divergence|overbought|cooling\s+momentum|weakening\s+momentum|negative\s+delta|rsi\s+(?:falling|declining|below\s+4[05]))\b/i.test(
    `${indText} ${flowText} ${chartText}`
  );
  const bullishMomentum = /\b(bullish\s+divergence|oversold|rising\s+momentum|positive\s+delta|rsi\s+(?:rising|above\s+5[5-9]|above\s+60))\b/i.test(
    `${indText} ${flowText} ${chartText}`
  );

  if (bullishTrend && bearishMomentum) {
    conflicts.push({
      specialists: ['Chart Intelligence / Market Structure', 'Indicators / Order Flow'],
      topic: 'trend_vs_momentum',
      summary:
        'Structural trend signals lean bullish while momentum or divergence indicators show cooling/bearish pressure; weigh both rather than presenting a one-sided directional conclusion.',
      severity: 'warning',
    });
  } else if (bearishTrend && bullishMomentum) {
    conflicts.push({
      specialists: ['Chart Intelligence / Market Structure', 'Indicators / Order Flow'],
      topic: 'trend_vs_momentum',
      summary:
        'Structural trend signals lean bearish while momentum or divergence indicators show emerging bullish/oversold counter-pressure.',
      severity: 'warning',
    });
  }

  const breakoutDetected = /\b(bos|breakout|break\s+of\s+structure|range\s+expansion)\b/i.test(structureText);
  const weakOrUnavailableFlow =
    /\b(low\s+volume|declining\s+volume|weak\s+volume|volume\s+divergence|unavailable|no\s+taker)\b/i.test(
      flowText
    ) ||
    packets.some(
      (p) => p.skillId === 'volume_order_flow' && (p.validationStatus === 'unavailable' || p.executionState === 'unavailable')
    );
  if (breakoutDetected && weakOrUnavailableFlow) {
    conflicts.push({
      specialists: ['Market Structure & Price Action', 'Volume & Order Flow'],
      topic: 'breakout_vs_volume_confirmation',
      summary:
        'Structure indicates a breakout or BOS, but confirming volume/order-flow evidence is weak or unavailable on this feed; treat breakout confirmation cautiously.',
      severity: 'warning',
    });
  }

  const pVal = quantReport?.stats?.twoSidedPValue;
  const hasPatterns = (quantReport?.stats?.mlClustering?.patterns?.length ?? 0) > 0;
  if (hasPatterns && typeof pVal === 'number' && Number.isFinite(pVal) && pVal > DEFAULT_SIGNIFICANCE_ALPHA) {
    conflicts.push({
      specialists: ['Market Structure & Price Action', 'Quantitative Mathematics'],
      topic: 'pattern_vs_statistical_significance',
      summary: `Retrospective chart pattern(s) were detected, but the sample return t-test is not statistically significant at α=${DEFAULT_SIGNIFICANCE_ALPHA.toFixed(2)} (p=${pVal.toFixed(3)}).`,
      severity: 'warning',
    });
  }

  const inSharpe = quantReport?.backtest?.inSample?.sharpeApprox;
  const oosSharpe = quantReport?.backtest?.outOfSample?.sharpeApprox;
  if (
    typeof inSharpe === 'number' &&
    typeof oosSharpe === 'number' &&
    inSharpe > 0.5 &&
    oosSharpe < inSharpe * 0.45
  ) {
    conflicts.push({
      specialists: ['Strategy Research', 'Validation & Quality Auditor'],
      topic: 'in_sample_vs_out_of_sample',
      summary: `In-sample Sharpe (${inSharpe.toFixed(2)}) contrasts sharply with out-of-sample Sharpe (${oosSharpe.toFixed(2)}), indicating potential overfitting or regime shift.`,
      severity: 'warning',
    });
  }

  return conflicts;
}

/**
 * Formats a compact 5-tier epistemic provenance summary for grounded model reasoning:
 * (1) Actually available chart data, (2) Deterministic engine calculations,
 * (3) Knowledge Centre specifications, (4) Inferred interpretations w/ limitations,
 * (5) Unavailable information.
 */
export function formatEpistemicGroundingSummary(
  synthesis: StructuredEvidenceSynthesis
): string {
  const lines: string[] = [];
  if (synthesis.directObservations.length > 0) {
    lines.push(`1. Available Chart State: ${synthesis.directObservations.slice(0, 3).join(' | ')}`);
  }
  if (synthesis.calculatedMetrics.length > 0) {
    lines.push(`2. Deterministic Calculations: ${synthesis.calculatedMetrics.slice(0, 3).join(' | ')}`);
  }
  if (synthesis.facts.length > 0) {
    lines.push(`3. Knowledge Centre Specs: ${synthesis.facts.slice(0, 3).join(' | ')}`);
  }
  if (synthesis.interpretations.length > 0) {
    lines.push(
      `4. Interpretations (with limitations): ${synthesis.interpretations.slice(0, 2).join(' | ')}`
    );
  }
  if (synthesis.unavailableInformation.length > 0) {
    lines.push(
      `5. Unavailable Data (DO NOT fabricate): ${synthesis.unavailableInformation.slice(0, 3).join(' | ')}`
    );
  }
  return lines.join('\n');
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
  const specialistConflicts = detectSpecialistConflicts(specialistPackets, input.quantReport);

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
      const sharedTag = pkt.isSharedEvidence ? ' [shared evidence]' : '';
      calculatedMetrics.push(
        `${pkt.skillName}${sharedTag}: ${pkt.calculationsUsed.slice(0, 5).join(', ')}`
      );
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

  const matchedCount = specialistPackets.filter((p) =>
    isExecutedSkillState(p.executionState)
  ).length;
  const blockedOrChallengedCount = specialistPackets.filter(
    (p) =>
      p.executionState === 'challenged' ||
      p.executionState === 'unavailable' ||
      p.executionState === 'insufficient_data' ||
      p.executionState === 'failed'
  ).length;
  const sharedCount = specialistPackets.filter((p) => p.isSharedEvidence).length;

  return {
    planId: input.plan.planId,
    primarySkillId: input.plan.primarySkill.skillId,
    evidenceSupportLevel,
    specialistPackets,
    auditorChallenges,
    ...(specialistConflicts.length > 0 ? { specialistConflicts } : {}),
    facts: Array.from(new Set(facts)),
    directObservations: Array.from(new Set(directObservations)),
    calculatedMetrics: Array.from(new Set(calculatedMetrics)),
    interpretations: Array.from(new Set(interpretations)),
    hypotheses: Array.from(new Set(hypotheses)),
    unavailableInformation: Array.from(new Set(unavailableInformation)),
    methodologyNote: `Synthesized using deterministic MEVO specialist engines (${matchedCount}/${specialistPackets.length} packet(s) executed cleanly${sharedCount > 0 ? `, ${sharedCount} shared` : ''}${blockedOrChallengedCount > 0 ? `, ${blockedOrChallengedCount} challenged/unavailable` : ''}) and single-model reasoning under Skill Registry v${getSkillById(input.plan.primarySkill.skillId).version}; no separate independent AI models were fabricated or invoked.`,
  };
}
