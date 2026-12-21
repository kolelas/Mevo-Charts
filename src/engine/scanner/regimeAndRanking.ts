/**
 * MEVO Charts — Batch 6: Market Regime Intelligence, Transparent Opportunity Ranking
 * & Specialized Signal Scan Modules
 *
 * All classifications combine multiple measurable inputs and disclose
 * supporting/conflicting evidence and missing data. Scores are heuristic
 * weighted summaries (0–100) — NOT calibrated probabilities of profit.
 */

import type {
  FactorScoreEntry,
  MarketRegimeAssessment,
  MarketRegimeId,
  RankingWeights,
  ScannerMetrics,
  ScanSignalBadge,
  ScoreExplanation,
} from './types';

export const REGIME_LABELS: Record<MarketRegimeId, string> = {
  trending_up: 'Trending Up',
  trending_down: 'Trending Down',
  range_bound: 'Range-Bound',
  high_volatility: 'High Volatility',
  low_volatility: 'Low Volatility',
  vol_expansion: 'Vol Expansion',
  vol_contraction: 'Vol Contraction',
  transition: 'Transition / Uncertain',
};

/**
 * Multi-factor regime classifier using ADX, EMA slope, price structure,
 * ATR percentile, realized vol, range expansion, momentum (ROC), and relative volume.
 * Never classifies from a single indicator alone.
 */
export function classifyMarketRegime(
  m: ScannerMetrics,
  nowMs = Date.now()
): MarketRegimeAssessment {
  const inputsUsed: Record<string, number | string | boolean | null> = {
    adx14: m.adx14 != null ? Number(m.adx14.toFixed(1)) : null,
    ema20SlopePct: m.ema20SlopePct != null ? Number(m.ema20SlopePct.toFixed(2)) : null,
    ema50SlopePct: m.ema50SlopePct != null ? Number(m.ema50SlopePct.toFixed(2)) : null,
    structure: m.structurePattern,
    volPercentile: m.volPercentile != null ? Number(m.volPercentile.toFixed(0)) : null,
    rangeExpansion: m.rangeExpansionRatio != null ? Number(m.rangeExpansionRatio.toFixed(2)) : null,
    roc10Pct: m.roc10Pct != null ? Number(m.roc10Pct.toFixed(2)) : null,
    relVol: m.relativeVolume != null ? Number(m.relativeVolume.toFixed(2)) : null,
  };

  if (m.barCount < 25 || m.price == null) {
    return {
      regime: 'transition',
      label: REGIME_LABELS.transition,
      evidenceScore: 0,
      timeframe: m.timeframe,
      calculatedAtMs: nowMs,
      inputsUsed,
      supportingFactors: [],
      conflictingFactors: ['Insufficient historical bar count (< 25 bars) for multi-factor regime assessment.'],
      explanation: 'Insufficient data to classify regime reliably.',
      dataQuality: m.dataStatus,
      isUncertain: true,
    };
  }

  let bullScore = 0;
  let bearScore = 0;
  let rangeScore = 0;
  let expScore = 0;
  let compScore = 0;
  const supporting: string[] = [];
  const conflicting: string[] = [];

  if (m.adx14 != null) {
    if (m.adx14 >= 25) {
      if (m.ema20AboveEma50) bullScore += 22;
      else if (m.ema20AboveEma50 === false) bearScore += 22;
      supporting.push(`ADX ${m.adx14.toFixed(1)} ≥ 25 indicates active directional trend.`);
    } else if (m.adx14 <= 18) {
      rangeScore += 26;
      supporting.push(`ADX ${m.adx14.toFixed(1)} ≤ 18 signals weak trend / ranging conditions.`);
    } else {
      conflicting.push(`ADX ${m.adx14.toFixed(1)} sits in neutral transition band (18–25).`);
    }
  } else {
    conflicting.push('ADX unavailable (< 28 closed bars).');
  }

  if (m.ema20SlopePct != null) {
    if (m.ema20SlopePct > 0.35) {
      bullScore += 18;
      if (m.ema50SlopePct != null && m.ema50SlopePct < -0.1) conflicting.push('EMA20 rising while EMA50 slopes down.');
    } else if (m.ema20SlopePct < -0.35) {
      bearScore += 18;
      if (m.ema50SlopePct != null && m.ema50SlopePct > 0.1) conflicting.push('EMA20 falling while EMA50 slopes up.');
    } else {
      rangeScore += 14;
    }
  }

  if (m.aboveEma20 === true && m.aboveEma50 === true) bullScore += 15;
  else if (m.aboveEma20 === false && m.aboveEma50 === false) bearScore += 15;
  else if (m.aboveEma20 != null && m.aboveEma50 != null) {
    conflicting.push('Price sits between EMA20 and EMA50 (mixed trend alignment).');
  }

  if (m.structurePattern === 'HH/HL') {
    bullScore += 20;
    supporting.push('Causal swing structure shows HH/HL.');
  } else if (m.structurePattern === 'LH/LL') {
    bearScore += 20;
    supporting.push('Causal swing structure shows LH/LL.');
  } else if (m.structurePattern === 'Mixed') {
    rangeScore += 12;
    conflicting.push('Swing structure is mixed (no clean HH/HL or LH/LL sequence).');
  }

  if (m.roc10Pct != null) {
    if (m.roc10Pct > 2) bullScore += 12;
    else if (m.roc10Pct < -2) bearScore += 12;
  }

  if (m.volPercentile != null) {
    if (m.volPercentile >= 80) {
      expScore += 28;
      supporting.push(`Volatility percentile at ${m.volPercentile.toFixed(0)}th (elevated).`);
    } else if (m.volPercentile <= 22) {
      compScore += 28;
      supporting.push(`Volatility percentile at ${m.volPercentile.toFixed(0)}th (compressed).`);
    }
  }
  if (m.rangeExpansionRatio != null) {
    if (m.rangeExpansionRatio >= 1.6) {
      expScore += 22;
      supporting.push(`Range expansion ${m.rangeExpansionRatio.toFixed(2)}× 20-bar mean.`);
    } else if (m.rangeExpansionRatio <= 0.65) {
      compScore += 18;
    }
  }
  if (m.bbWidthPct != null && m.bbWidthPct < 2.2) {
    compScore += 16;
    supporting.push(`Tight Bollinger width (${m.bbWidthPct.toFixed(2)}%).`);
  }
  if (m.relativeVolume != null && m.relativeVolume >= 1.8) {
    expScore += 10;
  }

  // Decide regime prioritizing strong directional or clear volatility extremes
  let regime: MarketRegimeId = 'transition';
  let rawEv = 35;

  if (expScore >= 42 && Math.max(bullScore, bearScore) < 55) {
    regime = m.rangeExpansionRatio != null && m.rangeExpansionRatio >= 1.6 ? 'vol_expansion' : 'high_volatility';
    rawEv = Math.min(92, expScore + 25);
  } else if (compScore >= 40) {
    regime = m.bbWidthPct != null && m.bbWidthPct < 2.2 ? 'vol_contraction' : 'low_volatility';
    rawEv = Math.min(90, compScore + 22);
  } else if (bullScore >= 48 && bullScore - bearScore >= 20) {
    regime = 'trending_up';
    rawEv = Math.min(95, bullScore + (m.mtfAligned ? 10 : 0));
    if (bearScore >= 20) conflicting.push('Residual bearish pressure present.');
  } else if (bearScore >= 48 && bearScore - bullScore >= 20) {
    regime = 'trending_down';
    rawEv = Math.min(95, bearScore + (m.mtfAligned ? 10 : 0));
    if (bullScore >= 20) conflicting.push('Residual bullish pressure present.');
  } else if (rangeScore >= 36) {
    regime = 'range_bound';
    rawEv = Math.min(88, rangeScore + 18);
  } else {
    regime = 'transition';
    rawEv = Math.max(20, Math.min(55, Math.max(bullScore, bearScore, rangeScore)));
    conflicting.push('Trend, structure, and volatility factors do not strongly agree.');
  }

  if (m.mtfConflict) {
    rawEv = Math.max(15, rawEv - 12);
    conflicting.push('Base timeframe conflicts with higher-timeframe EMA trend.');
  }
  if (m.isSynthetic) {
    conflicting.push('Derived from synthetic demo data (non-live).');
  }

  const isUncertain = regime === 'transition' || rawEv < 48 || conflicting.length >= 3;
  const explanation = `${REGIME_LABELS[regime]} (evidence ${rawEv}/100). ${
    supporting.length ? supporting.slice(0, 2).join(' ') : 'Limited confirming factors.'
  }${conflicting.length ? ` Caveat: ${conflicting[0]}` : ''}`;

  return {
    regime,
    label: REGIME_LABELS[regime],
    evidenceScore: Math.round(rawEv),
    timeframe: m.timeframe,
    calculatedAtMs: nowMs,
    inputsUsed,
    supportingFactors: supporting,
    conflictingFactors: conflicting,
    explanation,
    dataQuality: m.dataStatus,
    isUncertain,
  };
}

/**
 * 16 explicit rule-based scan signals distinguishing confirmed closed-bar events
 * from developing unclosed-bar conditions.
 */
export function detectScanSignals(m: ScannerMetrics): ScanSignalBadge[] {
  const out: ScanSignalBadge[] = [];
  if (m.isBreakoutConfirmed) {
    out.push({
      id: 'bo_conf',
      label: 'Breakout',
      direction: 'bull',
      status: 'confirmed',
      rule: 'Closed bar closed above prior 20-bar high.',
    });
  } else if (m.isBreakoutDeveloping) {
    out.push({
      id: 'bo_dev',
      label: 'Breakout?',
      direction: 'bull',
      status: 'developing',
      rule: 'Unclosed forming bar probing above 20-bar high (not yet confirmed).',
    });
  }
  if (m.isBreakdownConfirmed) {
    out.push({
      id: 'bd_conf',
      label: 'Breakdown',
      direction: 'bear',
      status: 'confirmed',
      rule: 'Closed bar closed below prior 20-bar low.',
    });
  } else if (m.isBreakdownDeveloping) {
    out.push({
      id: 'bd_dev',
      label: 'Breakdown?',
      direction: 'bear',
      status: 'developing',
      rule: 'Unclosed forming bar probing below 20-bar low (not yet confirmed).',
    });
  }
  if (m.isNewHigh20) {
    out.push({ id: 'nh20', label: '20B High', direction: 'bull', status: 'confirmed', rule: 'Closed high reached new 20-bar high.' });
  }
  if (m.isNewLow20) {
    out.push({ id: 'nl20', label: '20B Low', direction: 'bear', status: 'confirmed', rule: 'Closed low reached new 20-bar low.' });
  }
  if (m.emaCrossBull) {
    out.push({ id: 'ema_xb', label: 'EMA 20/50 X↑', direction: 'bull', status: 'confirmed', rule: 'EMA20 crossed above EMA50 on closed bar.' });
  }
  if (m.emaCrossBear) {
    out.push({ id: 'ema_xs', label: 'EMA 20/50 X↓', direction: 'bear', status: 'confirmed', rule: 'EMA20 crossed below EMA50 on closed bar.' });
  }
  if (m.aboveEma20 && m.ema20AboveEma50 && m.adx14 != null && m.adx14 >= 22) {
    out.push({ id: 'trend_cont_u', label: 'Trend Cont↑', direction: 'bull', status: 'confirmed', rule: 'Price > EMA20 > EMA50 with ADX ≥ 22.' });
  } else if (m.aboveEma20 === false && m.ema20AboveEma50 === false && m.adx14 != null && m.adx14 >= 22) {
    out.push({ id: 'trend_cont_d', label: 'Trend Cont↓', direction: 'bear', status: 'confirmed', rule: 'Price < EMA20 < EMA50 with ADX ≥ 22.' });
  }
  if (m.roc10Pct != null && m.roc10Pct >= 4 && m.macdHist != null && m.macdHist > 0) {
    out.push({ id: 'mom_acc', label: 'Mom Accel', direction: 'bull', status: 'confirmed', rule: 'ROC(10) ≥ 4% with positive MACD histogram.' });
  } else if (m.roc10Pct != null && m.roc10Pct <= -4 && m.macdHist != null && m.macdHist < 0) {
    out.push({ id: 'mom_acc_d', label: 'Mom Accel↓', direction: 'bear', status: 'confirmed', rule: 'ROC(10) ≤ -4% with negative MACD histogram.' });
  }
  if (m.rsi14 != null && m.rsi14 >= 75) {
    out.push({ id: 'mom_exh_hi', label: 'RSI Exhaust↑', direction: 'neutral', status: 'confirmed', rule: 'RSI(14) ≥ 75 (stretched upside).' });
  } else if (m.rsi14 != null && m.rsi14 <= 25) {
    out.push({ id: 'mom_exh_lo', label: 'RSI Exhaust↓', direction: 'neutral', status: 'confirmed', rule: 'RSI(14) ≤ 25 (stretched downside).' });
  }
  if (m.volExpansionFlag) {
    out.push({ id: 'vol_exp', label: 'Vol Expand', direction: 'neutral', status: 'confirmed', rule: 'ATR% ≥ 75th pct or range ≥ 1.6× 20-bar mean.' });
  }
  if (m.volCompressionFlag) {
    out.push({ id: 'vol_cmp', label: 'Squeeze', direction: 'neutral', status: 'confirmed', rule: 'ATR% ≤ 25th pct with compressed Bollinger width.' });
  }
  if (m.volumeExpansion) {
    out.push({ id: 'rvol', label: 'RelVol Surge', direction: 'neutral', status: m.isDevelopingBar ? 'developing' : 'confirmed', rule: 'Relative volume ≥ 1.5× 20-bar average.' });
  }
  if (m.mtfAligned) {
    out.push({ id: 'mtf_ok', label: 'MTF Aligned', direction: m.htfTrendDir === 1 ? 'bull' : 'bear', status: 'confirmed', rule: 'Base and higher-timeframe EMA trends agree.' });
  } else if (m.mtfConflict) {
    out.push({ id: 'mtf_cf', label: 'MTF Conflict', direction: 'neutral', status: 'confirmed', rule: 'Base and higher-timeframe EMA trends conflict.' });
  }
  if (m.vwapReclaim) {
    out.push({ id: 'vwap_rec', label: 'VWAP Reclaim', direction: 'bull', status: 'confirmed', rule: 'Closed back above UTC session VWAP.' });
  }
  if (m.distToResistancePct != null && m.distToResistancePct >= 0 && m.distToResistancePct <= 1.0) {
    out.push({ id: 'near_res', label: 'Near Res', direction: 'neutral', status: 'confirmed', rule: 'Within 1.0% of prior causal swing high.' });
  }
  if (m.distToSupportPct != null && m.distToSupportPct >= 0 && m.distToSupportPct <= 1.0) {
    out.push({ id: 'near_sup', label: 'Near Sup', direction: 'neutral', status: 'confirmed', rule: 'Within 1.0% of prior causal swing low.' });
  }
  if (m.priceChangePct != null && m.relativeVolume != null && m.priceChangePct > 1.0 && m.relativeVolume < 0.65) {
    out.push({ id: 'pv_div', label: 'Price/Vol Div', direction: 'neutral', status: 'confirmed', rule: 'Positive move on unusually light relative volume (< 0.65×).' });
  }
  if (m.structurePattern === 'HH/HL') {
    out.push({ id: 'str_hh', label: 'HH/HL', direction: 'bull', status: 'confirmed', rule: 'Confirmed causal higher-high / higher-low swing sequence.' });
  } else if (m.structurePattern === 'LH/LL') {
    out.push({ id: 'str_ll', label: 'LH/LL', direction: 'bear', status: 'confirmed', rule: 'Confirmed causal lower-high / lower-low swing sequence.' });
  }
  return out;
}

function clamp100(v: number): number {
  return Math.max(0, Math.min(100, v));
}

const FACTOR_LABELS: Record<keyof RankingWeights, string> = {
  trendStrength: 'Trend Strength',
  momentum: 'Momentum',
  relativeVolume: 'Relative Volume',
  volatilityCondition: 'Volatility Fit',
  breakoutStrength: 'Breakout / Structure',
  liquidity: 'Liquidity',
  spreadTightness: 'Spread Tightness',
  relativeStrength: 'Relative Strength',
  mtfAlignment: 'MTF Alignment',
  orderFlowConfirmation: 'Order Flow',
  dataQuality: 'Data Quality',
};

/**
 * Transparent weighted opportunity score across ONLY available factors.
 * Explicitly lists positive drivers, negative drivers, and missing evidence.
 */
export function scoreScannerRow(
  m: ScannerMetrics,
  weights: RankingWeights,
  preferHighVolatility = false
): ScoreExplanation {
  const raw: Record<keyof RankingWeights, { val: number | null; note: string }> = {
    trendStrength: {
      val:
        m.adx14 != null
          ? clamp100(
              m.adx14 * 2 +
                (m.ema20AboveEma50 === true && m.aboveEma20 ? 25 : m.ema20AboveEma50 === false && m.aboveEma20 === false ? 25 : 0)
            )
          : null,
      note: m.adx14 != null ? `ADX ${m.adx14.toFixed(1)}, EMA align=${String(m.ema20AboveEma50)}` : 'Requires ≥ 28 bars',
    },
    momentum: {
      val:
        m.roc10Pct != null || m.rsi14 != null
          ? clamp100(
              50 +
                (m.roc10Pct != null ? Math.max(-35, Math.min(35, m.roc10Pct * 4)) : 0) +
                (m.rsi14 != null ? (m.rsi14 - 50) * 0.45 : 0)
            )
          : null,
      note: `ROC10=${m.roc10Pct != null ? m.roc10Pct.toFixed(2) + '%' : 'N/A'}, RSI=${m.rsi14 != null ? m.rsi14.toFixed(1) : 'N/A'}`,
    },
    relativeVolume: {
      val: m.relativeVolume != null ? clamp100((m.relativeVolume / 2.5) * 85) : null,
      note: m.relativeVolume != null ? `${m.relativeVolume.toFixed(2)}× 20-bar avg` : 'Requires ≥ 21 bars',
    },
    volatilityCondition: {
      val:
        m.volPercentile != null
          ? clamp100(preferHighVolatility ? m.volPercentile : 100 - Math.abs(m.volPercentile - 55) * 1.4)
          : null,
      note:
        m.volPercentile != null
          ? `Vol pct=${m.volPercentile.toFixed(0)}th (${preferHighVolatility ? 'high-vol preferred' : 'balanced preferred'})`
          : 'Requires ATR history',
    },
    breakoutStrength: {
      val:
        m.rangePositionPct != null
          ? clamp100(
              m.isBreakoutConfirmed
                ? 92
                : m.isBreakdownConfirmed
                  ? 82
                  : m.isBreakoutDeveloping
                    ? 72
                    : Math.abs(m.rangePositionPct - 50) * 1.5
            )
          : null,
      note: m.isBreakoutConfirmed
        ? 'Confirmed breakout close'
        : m.isBreakdownConfirmed
          ? 'Confirmed breakdown close'
          : m.isBreakoutDeveloping
            ? 'Developing breakout (unconfirmed)'
            : `Range pos ${m.rangePositionPct != null ? m.rangePositionPct.toFixed(0) + '%' : 'N/A'}`,
    },
    liquidity: {
      val: m.liquidityBandScore,
      note:
        m.quoteVolume != null
          ? `24h Q-Vol ${(m.quoteVolume / 1e6).toFixed(1)}M`
          : 'No live quote volume ticker',
    },
    spreadTightness: {
      val: m.spreadBps != null ? clamp100(100 - m.spreadBps * 4) : null,
      note: m.spreadBps != null ? `L2 spread ${m.spreadBps.toFixed(1)} bps` : 'No synchronized L2 book',
    },
    relativeStrength: {
      val: m.relativeStrengthPct != null ? clamp100(50 + m.relativeStrengthPct * 3.5) : null,
      note:
        m.relativeStrengthPct != null
          ? `${m.relativeStrengthPct >= 0 ? '+' : ''}${m.relativeStrengthPct.toFixed(2)}% vs benchmark`
          : 'No benchmark alignment',
    },
    mtfAlignment: {
      val: m.mtfAligned === true ? 90 : m.mtfConflict === true ? 25 : null,
      note: m.mtfAligned ? 'Aligned with HTF EMA' : m.mtfConflict ? 'Conflicting HTF EMA' : 'HTF bars not loaded',
    },
    orderFlowConfirmation: {
      val:
        m.cvdVerified && m.buySellImbalancePct != null
          ? clamp100(50 + m.buySellImbalancePct * 1.8)
          : m.domImbalancePct != null
            ? clamp100(50 + m.domImbalancePct * 0.8)
            : null,
      note:
        m.cvdVerified && m.buySellImbalancePct != null
          ? `Verified taker imb ${m.buySellImbalancePct.toFixed(1)}%`
          : m.domImbalancePct != null
            ? `DOM imb ${m.domImbalancePct.toFixed(1)}%`
            : 'Verified taker/L2 unavailable',
    },
    dataQuality: {
      val: m.dataQualityScore,
      note: `Status: ${m.dataStatus} (${m.barCount} bars, ${m.missingBarCount} gaps)`,
    },
  };

  const keys = Object.keys(FACTOR_LABELS) as Array<keyof RankingWeights>;
  let totalWeight = 0;
  let coveredWeight = 0;
  let weightedSum = 0;
  const factors: FactorScoreEntry[] = [];
  const positiveDrivers: string[] = [];
  const negativeDrivers: string[] = [];
  const missingEvidence: string[] = [];

  for (const k of keys) {
    const w = Math.max(0, weights[k] || 0);
    if (w <= 0) continue;
    totalWeight += w;
    const entry = raw[k];
    if (entry.val == null) {
      missingEvidence.push(`${FACTOR_LABELS[k]} (${entry.note})`);
      factors.push({ factor: k, label: FACTOR_LABELS[k], rawScore: null, weight: w, weightedContribution: 0, note: entry.note });
    } else {
      coveredWeight += w;
      const contrib = entry.val * w;
      weightedSum += contrib;
      factors.push({
        factor: k,
        label: FACTOR_LABELS[k],
        rawScore: Math.round(entry.val),
        weight: w,
        weightedContribution: contrib,
        note: entry.note,
      });
      if (entry.val >= 68) positiveDrivers.push(`${FACTOR_LABELS[k]} (${Math.round(entry.val)}/100: ${entry.note})`);
      else if (entry.val <= 38) negativeDrivers.push(`${FACTOR_LABELS[k]} (${Math.round(entry.val)}/100: ${entry.note})`);
    }
  }

  const overallScore = coveredWeight > 0 ? Math.round(weightedSum / coveredWeight) : 0;
  const coveragePct = totalWeight > 0 ? Math.round((coveredWeight / totalWeight) * 100) : 0;

  const limitations: string[] = [];
  if (coveragePct < 70) limitations.push(`Only ${coveragePct}% of weighted factors have observed data.`);
  if (m.isSynthetic) limitations.push('Synthetic demo instrument — score is non-live.');
  if (m.isDevelopingBar) limitations.push('Latest bar is still forming (developing).');

  return {
    overallScore,
    coveragePct,
    factors,
    positiveDrivers: positiveDrivers.slice(0, 4),
    negativeDrivers: negativeDrivers.slice(0, 4),
    missingEvidence,
    limitations,
    disclaimer: 'Heuristic weighted ranking score (0–100), NOT a calibrated probability of profit.',
  };
}
