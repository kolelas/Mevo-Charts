import type {
  EpistemicCategory,
  EvidenceAssessment,
  EvidenceSupportLevel,
  RetrievedKnowledgeHit,
  SpecialistRoutingPlan,
} from './types.ts';

export interface EvidenceAssessmentInput {
  query: string;
  hits: RetrievedKnowledgeHit[];
  specialistPlan: SpecialistRoutingPlan;
  hasChartState?: boolean;
  requiresOrderFlowData?: boolean;
  orderFlowAvailable?: boolean;
  requiresLiveDepth?: boolean;
  liveDepthAvailable?: boolean;
}

const ORDER_FLOW_RE = /\b(cvd|bar\s*delta|footprint|aggtrades?|taker\s*buy|taker\s*sell|order\s*flow\s*delta)\b/i;
const LIVE_DEPTH_RE = /\b(order\s*book|dom|bid.?ask\s*wall|resting\s*liquidity|l2\s*depth|spoof|iceberg)\b/i;
const PREDICTIVE_RE = /\b(will price|guarantee|certainly|100%|predict exact|financial advice|should i buy|should i sell)\b/i;

export function assessEvidenceSupport(input: EvidenceAssessmentInput): EvidenceAssessment {
  const { query, hits, hasChartState = false } = input;
  const topScore = hits[0]?.normalizedScore ?? 0;
  const needsOrderFlow = input.requiresOrderFlowData ?? ORDER_FLOW_RE.test(query);
  const needsDepth = input.requiresLiveDepth ?? LIVE_DEPTH_RE.test(query);
  const orderFlowUnavailable = needsOrderFlow && input.orderFlowAvailable === false;
  const depthUnavailable = needsDepth && input.liveDepthAvailable === false;

  let level: EvidenceSupportLevel;
  let basisSummary: string;

  if (orderFlowUnavailable || depthUnavailable) {
    level = 'Unsupported or unavailable';
    basisSummary =
      'Required taker-level or live L2 depth provenance is unavailable on the current feed/window; only structural definitions and provenance limits can be explained.';
  } else if (hits.length === 0 || topScore < 0.22) {
    level = hasChartState ? 'Interpretative' : 'Unsupported or unavailable';
    basisSummary = hasChartState
      ? 'Minimal direct Knowledge Centre match; reasoning relies primarily on chart inspection primitives and general analytical principles.'
      : 'No strong Knowledge Centre entry matched the request cleanly; avoid speculative claims.';
  } else if (topScore >= 0.58 && hits.length >= 1 && !PREDICTIVE_RE.test(query)) {
    level = 'Strongly supported';
    basisSummary =
      'Grounded directly in verified MEVO implementation specifications, primary mathematical formulas, and authoritative literature in the Knowledge Centre.';
  } else if (topScore >= 0.32) {
    level = 'Partially supported';
    basisSummary =
      'Supported by retrieved Knowledge Centre principles and MEVO documentation, while chart-specific conclusions remain contingent on active market conditions and closed-bar state.';
  } else {
    level = 'Interpretative';
    basisSummary =
      'Concepts involve discretionary school conventions or context-dependent visual interpretation rather than deterministic mathematical identity.';
  }

  const epistemicSeparations: Array<{
    category: EpistemicCategory;
    label: string;
    detail: string;
  }> = [
    {
      category: 'verified_fact',
      label: 'Verified Knowledge & Code Fact',
      detail:
        hits.length > 0
          ? `Retrieved ${hits.length} authoritative Knowledge Centre entry/entries (${hits
              .slice(0, 3)
              .map((h) => h.entry.title)
              .join('; ')}).`
          : 'No verified Knowledge Centre reference matched strongly.',
    },
    {
      category: 'calculation',
      label: 'Mathematical / Algorithmic Calculation',
      detail: hits.some((h) => Boolean(h.entry.formula))
        ? 'Exact deterministic indicator/quant formulas verified against `src/engine/indicators.ts` and `src/engine/quant/*`.'
        : 'Qualitative framework; no additional numerical formula required.',
    },
    {
      category: 'chart_observation',
      label: 'Live Chart Observation',
      detail: hasChartState
        ? 'Must cite only values verified via `inspect_chart_state` or explicit execution ledger checks.'
        : 'No active chart snapshot inspected yet; treat chart-specific assertions conservatively until `inspect_chart_state` runs.',
    },
    {
      category: 'interpretation',
      label: 'Analytical Interpretation',
      detail: `${input.specialistPlan.primaryRole.title} frames probabilistic tendencies and competing market conventions without certainty claims.`,
    },
    {
      category: 'unverified_hypothesis',
      label: 'Unverified / Forward Hypothesis',
      detail:
        'Future price direction, break sustainability, or unclosed forming-bar signals remain unverified hypotheses—never guarantees.',
    },
  ];

  if (orderFlowUnavailable || depthUnavailable) {
    epistemicSeparations.push({
      category: 'unavailable',
      label: 'Unavailable Market Data',
      detail:
        orderFlowUnavailable && depthUnavailable
          ? 'Both verified taker delta provenance and live L2 DOM depth are currently UNAVAILABLE.'
          : orderFlowUnavailable
            ? 'Verified exchange taker buy/sell provenance is UNAVAILABLE for this symbol/window—CVD/Bar Delta cannot be fabricated.'
            : 'Live L2 DOM order book depth is currently DISCONNECTED or UNAVAILABLE.',
    });
  }

  const gapsOrLimitations: string[] = [];
  for (const hit of hits.slice(0, 3)) {
    for (const lim of hit.entry.limitations.slice(0, 1)) {
      gapsOrLimitations.push(lim);
    }
  }
  if (!hasChartState) {
    gapsOrLimitations.push('Live OHLCV bar metrics and active indicator values are not verified unless chart state is inspected.');
  }

  return {
    level,
    basisSummary,
    epistemicSeparations,
    gapsOrLimitations: [...new Set(gapsOrLimitations)],
    noFabricatedConfidenceRule:
      'Use only qualitative support tiers (Strongly supported / Partially supported / Interpretative / Unsupported or unavailable). NEVER invent numerical confidence percentages (e.g., "85% certain") unless backed by a defined empirical sample count.',
  };
}
