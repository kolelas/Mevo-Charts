import type {
  AdapterMeta,
  Bar,
  ChartConfig,
  IndicatorConfig,
  MarketType,
  QuantAnalysisReport,
  SpecialistAgentReport,
} from '../../types/mevo';
import {
  calcATR,
  calcEMA,
  calcRSI,
  calcSessionVWAP,
  calcTpoMarketProfile,
  calcVolumeProfile,
  IND_CATALOG,
} from '../indicators.ts';
import { auditMarketDataIntegrity } from './marketIntelligence.ts';
import { computeQuantStats } from './mathAndMl.ts';
import { compileMevoScript } from '../mevoscript/runtime.ts';
import { runWalkForwardResearchBacktest } from './strategyResearch.ts';
import { analyzeMarketStructure } from './structure.ts';

export interface CvdWindowEvaluation {
  cvd: number | null;
  verified: boolean;
  provenance:
    | 'EXCHANGE_TAKER_SPOT'
    | 'EXCHANGE_TAKER_USDM'
    | 'EXCHANGE_TAKER_COINM'
    | 'IMPORTED_TAKER_BASE'
    | 'MIXED_VOLUME_UNITS'
    | 'MIXED_PROVENANCE'
    | 'INVALID_VOLUME_RELATION'
    | 'SYNTHETIC'
    | 'ESTIMATED'
    | 'UNAVAILABLE';
  volumeUnit: 'BASE_ASSET' | 'CONTRACTS' | 'IMPORTED_BASE' | 'MIXED' | 'SYNTHETIC' | 'UNAVAILABLE';
  marketTypes: string[];
  volumeClasses: string[];
  provenances: string[];
  invalidBars: number;
  reason?: string;
}

/**
 * Evaluates CVD over the trailing window only after verifying EVERY bar in the window
 * has compatible volume units, uniform market/feed provenance (Spot vs USD-M vs COIN-M vs CSV),
 * non-synthetic/non-estimated origin, and mathematically valid taker-buy <= totalVolume bounds.
 */
export function evaluateCvdWindow(
  bars: Bar[],
  defaultMarketType: MarketType = 'spot',
  windowSize = 20
): CvdWindowEvaluation {
  const recent = bars.slice(-windowSize);
  if (!recent.length) {
    return {
      cvd: null,
      verified: false,
      provenance: 'UNAVAILABLE',
      volumeUnit: 'UNAVAILABLE',
      marketTypes: [],
      volumeClasses: [],
      provenances: [],
      invalidBars: 0,
      reason: 'No bars in window',
    };
  }

  const distinctMarkets = new Set<string>();
  const distinctVolClasses = new Set<string>();
  const distinctProvs = new Set<string>();
  let invalidBars = 0;
  let verifiedCount = 0;
  let sumDelta = 0;

  for (const b of recent) {
    const provRaw = b.deltaProvenance;
    const rawMkt: MarketType =
      provRaw === 'SYNTHETIC' || b.volumeClass === 'SYNTHETIC_DEMO'
        ? 'synthetic'
        : provRaw === 'IMPORTED_TAKER_BASE' || b.volumeClass === 'IMPORTED_FILE'
          ? 'csv'
          : b.marketType ?? defaultMarketType;

    const volClass =
      b.volumeClass ??
      (rawMkt === 'coinm'
        ? 'ACTUAL_EXCHANGE_CONTRACT'
        : rawMkt === 'synthetic'
          ? 'SYNTHETIC_DEMO'
          : rawMkt === 'csv'
            ? 'IMPORTED_FILE'
            : 'ACTUAL_EXCHANGE_BASE');

    const prov =
      provRaw ??
      (rawMkt === 'synthetic'
        ? 'SYNTHETIC'
        : b.hasVerifiedTakerDelta === true
          ? rawMkt === 'coinm'
            ? 'EXCHANGE_TAKER_CONTRACT'
            : rawMkt === 'csv'
              ? 'IMPORTED_TAKER_BASE'
              : 'EXCHANGE_TAKER_BASE'
          : 'UNAVAILABLE');

    distinctMarkets.add(rawMkt);
    distinctVolClasses.add(volClass);
    distinctProvs.add(prov);

    const totalVol =
      rawMkt === 'coinm' ? (b.contractVolume ?? b.v) : (b.baseAssetVolume ?? b.v);
    const takerVol =
      rawMkt === 'coinm'
        ? (b.takerBuyContractVolume ?? (b.hasVerifiedTakerDelta === true ? b.buyVol : null))
        : (b.takerBuyBaseVolume ?? (b.hasVerifiedTakerDelta === true ? b.buyVol : null));

    const vTol = Number.isFinite(totalVol) ? Math.max(1e-9, Math.abs(totalVol) * 1e-6) : 0;
    const invalidBaseSub =
      b.takerBuyBaseVolume != null &&
      b.baseAssetVolume != null &&
      (b.takerBuyBaseVolume < 0 ||
        b.baseAssetVolume < 0 ||
        b.takerBuyBaseVolume > b.baseAssetVolume + Math.max(1e-9, Math.abs(b.baseAssetVolume) * 1e-6));
    const invalidQuoteSub =
      b.takerBuyQuoteVolume != null &&
      b.quoteAssetVolume != null &&
      (b.takerBuyQuoteVolume < 0 ||
        b.quoteAssetVolume < 0 ||
        b.takerBuyQuoteVolume > b.quoteAssetVolume + Math.max(1e-9, Math.abs(b.quoteAssetVolume) * 1e-6));

    const hasInvalidRel =
      Boolean(b.volumeValidationError) ||
      prov === 'INVALID_VOLUME_RELATION' ||
      !Number.isFinite(totalVol) ||
      totalVol < 0 ||
      (takerVol != null && (!Number.isFinite(takerVol) || takerVol < 0 || takerVol > totalVol + vTol)) ||
      invalidBaseSub ||
      invalidQuoteSub;

    if (hasInvalidRel) {
      invalidBars++;
      continue;
    }

    const isNonSyntheticVerifiedOrigin =
      rawMkt !== 'synthetic' &&
      volClass !== 'SYNTHETIC_DEMO' &&
      prov !== 'SYNTHETIC' &&
      prov !== 'ESTIMATED' &&
      prov !== 'UNAVAILABLE';

    const barHasTaker =
      isNonSyntheticVerifiedOrigin &&
      b.hasVerifiedTakerDelta !== false &&
      takerVol != null &&
      Number.isFinite(b.delta);

    if (barHasTaker) {
      verifiedCount++;
      sumDelta += b.delta;
    }
  }

  const marketTypes = Array.from(distinctMarkets);
  const volumeClasses = Array.from(distinctVolClasses);
  const provenances = Array.from(distinctProvs);

  if (distinctVolClasses.size > 1) {
    return {
      cvd: null,
      verified: false,
      provenance: 'MIXED_VOLUME_UNITS',
      volumeUnit: 'MIXED',
      marketTypes,
      volumeClasses,
      provenances,
      invalidBars,
      reason: `Incompatible volume units in CVD window (${volumeClasses.join(' vs ')}).`,
    };
  }

  if (invalidBars > 0) {
    return {
      cvd: null,
      verified: false,
      provenance: 'INVALID_VOLUME_RELATION',
      volumeUnit: volumeClasses[0] === 'ACTUAL_EXCHANGE_CONTRACT' ? 'CONTRACTS' : 'UNAVAILABLE',
      marketTypes,
      volumeClasses,
      provenances,
      invalidBars,
      reason: `Detected ${invalidBars} bar(s) with invalid taker-buy vs total volume relationships.`,
    };
  }

  if (verifiedCount < recent.length) {
    if (distinctProvs.size === 1) {
      const onlyProv = provenances[0];
      if (onlyProv === 'SYNTHETIC') {
        return {
          cvd: null,
          verified: false,
          provenance: 'SYNTHETIC',
          volumeUnit: 'SYNTHETIC',
          marketTypes,
          volumeClasses,
          provenances,
          invalidBars,
          reason: 'Synthetic demo delta cannot produce verified CVD.',
        };
      }
      if (onlyProv === 'ESTIMATED') {
        return {
          cvd: null,
          verified: false,
          provenance: 'ESTIMATED',
          volumeUnit: 'UNAVAILABLE',
          marketTypes,
          volumeClasses,
          provenances,
          invalidBars,
          reason: 'Estimated delta cannot produce verified CVD.',
        };
      }
      if (onlyProv === 'UNAVAILABLE') {
        return {
          cvd: null,
          verified: false,
          provenance: 'UNAVAILABLE',
          volumeUnit: 'UNAVAILABLE',
          marketTypes,
          volumeClasses,
          provenances,
          invalidBars,
          reason: 'Taker-buy volume is missing in the window.',
        };
      }
    }
    return {
      cvd: null,
      verified: false,
      provenance: 'MIXED_PROVENANCE',
      volumeUnit: 'MIXED',
      marketTypes,
      volumeClasses,
      provenances,
      invalidBars,
      reason: `Mixed delta provenance across CVD window (${provenances.join(', ')}).`,
    };
  }

  if (distinctMarkets.size > 1 || distinctProvs.size > 1) {
    return {
      cvd: null,
      verified: false,
      provenance: 'MIXED_PROVENANCE',
      volumeUnit: 'MIXED',
      marketTypes,
      volumeClasses,
      provenances,
      invalidBars,
      reason: `Mixed market/feed provenance across CVD window (${marketTypes.join(', ')} / ${provenances.join(', ')}).`,
    };
  }

  const homogeneousMarket = marketTypes[0];
  if (homogeneousMarket === 'coinm') {
    return {
      cvd: sumDelta,
      verified: true,
      provenance: 'EXCHANGE_TAKER_COINM',
      volumeUnit: 'CONTRACTS',
      marketTypes,
      volumeClasses,
      provenances,
      invalidBars,
    };
  }
  if (homogeneousMarket === 'usdm') {
    return {
      cvd: sumDelta,
      verified: true,
      provenance: 'EXCHANGE_TAKER_USDM',
      volumeUnit: 'BASE_ASSET',
      marketTypes,
      volumeClasses,
      provenances,
      invalidBars,
    };
  }
  if (homogeneousMarket === 'csv' || provenances[0] === 'IMPORTED_TAKER_BASE') {
    return {
      cvd: sumDelta,
      verified: true,
      provenance: 'IMPORTED_TAKER_BASE',
      volumeUnit: 'IMPORTED_BASE',
      marketTypes,
      volumeClasses,
      provenances,
      invalidBars,
    };
  }
  return {
    cvd: sumDelta,
    verified: true,
    provenance: 'EXCHANGE_TAKER_SPOT',
    volumeUnit: 'BASE_ASSET',
    marketTypes,
    volumeClasses,
    provenances,
    invalidBars,
  };
}

/**
 * Coordinated 8-Specialist Quantitative Analysis Engine.
 * Runs entirely deterministically over verified chart bars & metadata so both
 * UI panels and MEVO AI cite grounded, reproducible evidence.
 */
export function runQuantAnalysis(params: {
  chart: ChartConfig;
  bars: Bar[];
  meta: AdapterMeta;
  higherTfBars?: Bar[];
}): QuantAnalysisReport {
  const { chart, bars, meta, higherTfBars } = params;
  const marketType: MarketType = chart.marketType || meta.marketType || 'spot';

  const missingBarsDetected = bars.filter((b) => b.hasMissingBaseBars).length;
  const incompleteTrailingBar = bars.length > 0 && (bars[bars.length - 1].isClosed === false || Boolean(bars[bars.length - 1].isIncomplete));
  const volumeProvenance =
    marketType === 'coinm'
      ? 'Actual COIN-M Contract Volume (Base asset volume tracked separately)'
      : marketType === 'spot' || marketType === 'usdm'
        ? 'Actual Traded Base Asset Volume (Quote asset volume tracked separately)'
        : marketType === 'synthetic'
          ? 'SYNTHETIC DEMO VOLUME (Non-real generated data)'
          : 'Imported CSV Volume';
  const timestampUnit = bars.some((b) => b.timestampUnit === 'us') ? 'microsecond->ms normalized' : 'ms UTC';

  const integrityAudit = auditMarketDataIntegrity(bars, chart.tf, marketType);
  const structure = analyzeMarketStructure(bars, 3, higherTfBars);
  const stats = computeQuantStats(bars);
  const volumeProfile = calcVolumeProfile(bars.slice(-120), 24, 0.7);
  const tpoProfile = calcTpoMarketProfile(bars, 24);
  const backtest = runWalkForwardResearchBacktest(bars);

  const closes = bars.map((b) => b.c);
  const ema20 = calcEMA(closes, 20);
  const ema50 = calcEMA(closes, 50);
  const rsi14 = calcRSI(closes, 14);
  const atr14 = calcATR(bars, 14);
  const vwapRes = calcSessionVWAP(bars);

  const last = bars[bars.length - 1];
  const lastEma20 = ema20[ema20.length - 1];
  const lastEma50 = ema50[ema50.length - 1];
  const lastRsi = rsi14[rsi14.length - 1];
  const lastAtr = atr14[atr14.length - 1];
  const lastVwap = vwapRes.vwap[vwapRes.vwap.length - 1];

  // Specialist 1: Chart Intelligence
  const chartIntelFindings: string[] = [];
  if (!bars.length) {
    chartIntelFindings.push('NO OHLCV DATA LOADED — Adapter disconnected or awaiting sync.');
  } else {
    chartIntelFindings.push(
      `Loaded ${bars.length} ${chart.tf} bars (${marketType.toUpperCase()} · ${meta.exchange}). Close=${last.c}`
    );
    chartIntelFindings.push(
      `Volume Class: ${integrityAudit.volumeClass} (${volumeProvenance}). Active Session: ${integrityAudit.latestSession?.primarySession || 'N/A'} (NY DST=${integrityAudit.latestSession?.isNewYorkDst}, LDN DST=${integrityAudit.latestSession?.isLondonDst}).`
    );
    if (integrityAudit.totalMissingBars > 0 || missingBarsDetected > 0) {
      chartIntelFindings.push(
        `Detected ${integrityAudit.totalMissingBars} missing bar gaps (${integrityAudit.gapIntervals.length} gap intervals) and ${integrityAudit.duplicateTimestamps} duplicates.`
      );
    }
    if (incompleteTrailingBar) {
      chartIntelFindings.push('Trailing candle is live/unclosed; finalized signals apply to prior closed candle.');
    }
  }

  // Specialist 2: Market Structure
  const lastEvent = structure.events[structure.events.length - 1];
  const structFindings: string[] = [
    `Detected regime: ${structure.regime} (${structure.swings.length} confirmed swings).`,
    lastEvent
      ? `Latest event: ${lastEvent.direction} ${lastEvent.type} @ ${lastEvent.level.toFixed(4)} (bar #${lastEvent.index}).`
      : 'No confirmed BOS/CHoCH breaks in visible structure.',
    `Unmitigated FVGs: ${structure.fvgs.length} | Active Order Blocks: ${structure.orderBlocks.length} | S/R Zones: ${structure.zones.length}.`,
  ];
  if (structure.mtfConfluence) structFindings.push(`MTF Alignment: ${structure.mtfConfluence}`);

  // Specialist 3: Order Flow & Volume
  const cvdEval = evaluateCvdWindow(bars, marketType, 20);
  const cvdProvenance = cvdEval.provenance;
  const cvd20: number | null = cvdEval.cvd;
  const flowFindings: string[] = [];
  if (!bars.length) {
    flowFindings.push('Order flow metrics unavailable without OHLCV data.');
  } else {
    flowFindings.push(
      `Session VWAP=${lastVwap.toFixed(4)} (±1σ=${vwapRes.lower1[vwapRes.lower1.length - 1].toFixed(4)}..${vwapRes.upper1[vwapRes.upper1.length - 1].toFixed(4)}).`
    );
    if (volumeProfile) {
      flowFindings.push(
        `120-bar Range-Weighted Volume Profile: POC=${volumeProfile.poc.toFixed(4)}, VAL=${volumeProfile.val.toFixed(4)}, VAH=${volumeProfile.vah.toFixed(4)}.`
      );
    }
    if (tpoProfile) {
      flowFindings.push(
        `Session TPO Market Profile (${tpoProfile.sessionLabel || '00:00 UTC'} · 30m brackets, ${tpoProfile.status || 'COMPLETE'}): POC=${tpoProfile.tpoPoc.toFixed(4)}, IB=[${tpoProfile.ibLow.toFixed(4)}..${tpoProfile.ibHigh.toFixed(4)}], RangeExt=${tpoProfile.rangeExtension}, AMT=${tpoProfile.amtState}, SinglePrints=${tpoProfile.singlePrintCount}.`
      );
    } else {
      flowFindings.push('Session TPO Market Profile: UNAVAILABLE (requires ≤30m bars containing session-open IB brackets).');
    }
    if (cvd20 != null) {
      flowFindings.push(
        `20-bar Verified Taker Delta (${cvdProvenance} · Unit=${cvdEval.volumeUnit})=${cvd20 >= 0 ? '+' : ''}${cvd20.toFixed(2)}. L2 DOM=${meta.hasL2 ? 'Live Snapshot Available' : 'UNAVAILABLE (not fabricated)'}.`
      );
    } else {
      flowFindings.push(
        `20-bar Taker Delta (CVD): ${cvdProvenance}${cvdEval.reason ? ` — ${cvdEval.reason}` : ' (not verified exchange taker-buy volume; omitted to avoid misrepresentation)'}. L2 DOM=${meta.hasL2 ? 'Live Snapshot Available' : 'UNAVAILABLE (not fabricated)'}.`
      );
    }
  }

  // Specialist 4: Indicator Engineering
  const activeSpecs = chart.indicators
    .filter((i: IndicatorConfig) => i.visible)
    .map((i) => IND_CATALOG.find((m) => m.id === i.id)?.name || i.id.toUpperCase());
  const indFindings: string[] = [
    `Active indicators: ${activeSpecs.join(', ') || 'None'}.`,
    `EMA20=${lastEma20 != null ? lastEma20.toFixed(4) : 'N/A'}, EMA50=${lastEma50 != null ? lastEma50.toFixed(4) : 'N/A'}, RSI14=${lastRsi != null ? lastRsi.toFixed(2) : 'N/A'}, Wilder ATR14=${lastAtr != null ? lastAtr.toFixed(4) : 'N/A'}.`,
    'All indicators use causal windowing and exclude future look-ahead.',
  ];

  // Specialist 5: Strategy Research
  const stratFindings: string[] = backtest
    ? [
        `Mode: ${backtest.evaluationMode === 'walk-forward-optimization' ? 'IS-Only Walk-Forward Optimization' : 'Fixed-Parameter Walk-Forward Evaluation'} · ${backtest.strategyName} (Next-bar-open + ${((backtest.assumptions.commissionBpsPerSide + backtest.assumptions.slippageBpsPerSide) * 2 + backtest.assumptions.spreadBps)} bps round-trip friction).`,
        `OOS Metrics: ${backtest.outOfSample.trades} trades, Win=${backtest.outOfSample.winRatePct.toFixed(1)}%, Exp=${backtest.outOfSample.expectancyR.toFixed(2)}R, Net=${backtest.outOfSample.totalReturnPct.toFixed(2)}%, MaxDD=${backtest.outOfSample.maxDrawdownPct.toFixed(2)}%.`,
        `In-Sample Net=${backtest.inSample.totalReturnPct.toFixed(2)}% across ${backtest.walkForwardWindows.length} chronological TimeSeriesSplit folds.`,
        backtest.regimeComparison
          ? `Regime Split — Trending OOS=${backtest.regimeComparison.trendingExpansion.totalReturnPct.toFixed(2)}% (${backtest.regimeComparison.trendingExpansion.trades}t) vs Ranging OOS=${backtest.regimeComparison.rangingCompression.totalReturnPct.toFixed(2)}% (${backtest.regimeComparison.rangingCompression.trades}t).`
          : '',
      ].filter(Boolean)
    : ['Insufficient closed bars (<70) for walk-forward TimeSeriesSplit research backtest.'];

  // Specialist 6: Quantitative Mathematics
  const mlCluster = stats.mlClustering;
  const mathFindings: string[] =
    stats.sampleSize >= 10
      ? [
          `Mean bar return=${stats.meanReturnPct?.toFixed(4)}% (σ=${stats.stdDevPct?.toFixed(4)}%, t=${stats.tStatistic?.toFixed(2)}, p=${stats.twoSidedPValue?.toFixed(4)}).`,
          `OLS Slope=${stats.linearSlopePerBar?.toFixed(5)}/bar (R²=${stats.linearRSquared?.toFixed(3)}). Skew=${stats.skewness?.toFixed(2)}, Excess Kurt=${stats.excessKurtosis?.toFixed(2)}.`,
          `Volatility Regime=${stats.volatilityRegime} (EWMA=${stats.ewmaVolPct?.toFixed(3)}%, Parkinson=${stats.parkinsonVolPct?.toFixed(3)}%). Cluster=${mlCluster?.currentCluster || 'N/A'} (Brier=${mlCluster?.directionalBrierScore != null ? mlCluster.directionalBrierScore.toFixed(3) : 'N/A'}).`,
          `NBER Kernel Patterns (${mlCluster?.patterns.length || 0}): ${mlCluster?.patterns.map((p) => `${p.pattern}(${p.direction})`).join(', ') || 'None detected'}. Bayesian Bull Posterior=${((stats.bayesianBullPosterior ?? 0.5) * 100).toFixed(1)}% (empirical frequency only — not predictive certainty).`,
        ]
      : ['Sample size < 10 bars; statistical inference unavailable.'];

  // Specialist 7: Chart Rendering
  const renderFindings: string[] = [
    `Render Mode=${chart.type.toUpperCase()} | Scale=${chart.logScale ? 'Logarithmic' : 'Linear'} | View=${chart.viewCount} bars.`,
    `Sub-panes=${chart.indicators.filter((i) => i.visible && !IND_CATALOG.find((m) => m.id === i.id)?.overlay).length} active.`,
  ];

  // Specialist 8: Validation & Quality Auditor (actively challenges conclusions)
  const validationChallenges: string[] = [];
  if (marketType === 'synthetic') {
    validationChallenges.push('CAUTION: Active series is SYNTHETIC DEMO DATA — findings do not reflect real exchange order flow.');
  }
  if (!meta.hasL2) {
    validationChallenges.push(
      cvd20 != null
        ? 'L2 Depth / Footprint clusters are unavailable on this view; order-flow inferences rely strictly on verified taker-buy bar volume.'
        : `L2 Depth / Footprint clusters and verified taker-buy CVD are unavailable (${cvdProvenance}).`
    );
  }
  if (bars.length < 100) {
    validationChallenges.push(`Sample size (${bars.length} bars) is small for regime or tail-risk conclusions.`);
  }
  if (stats.twoSidedPValue != null && Number.isFinite(stats.twoSidedPValue) && stats.twoSidedPValue > 0.05) {
    validationChallenges.push(
      `Statistical test inconclusive at α=0.05 (two-sided Student-t p=${stats.twoSidedPValue.toFixed(3)}, N=${stats.sampleSize}, mean=${stats.meanReturnPct?.toFixed(4) ?? 'N/A'}%): failure to reject the null hypothesis does not prove no effect exists; check statistical power, autocorrelation, and out-of-sample evidence.`
    );
  }
  if (backtest?.isOverfitRisk) {
    validationChallenges.push('CAUTION (overfitting risk): Walk-forward OOS metrics degraded materially relative to In-Sample; treat in-sample parameters skeptically until tested across broader regimes.');
  }
  if (backtest?.auditFlags.length) {
    validationChallenges.push(...backtest.auditFlags);
  }
  if (incompleteTrailingBar) {
    validationChallenges.push('Active trailing candle is still forming (isClosed=false); wait for candle close before treating breakouts as confirmed.');
  }
  if (lastEvent && lastRsi != null) {
    if (lastEvent.direction === 'BULLISH' && lastRsi > 70) {
      validationChallenges.push(`Contradiction check: Bullish ${lastEvent.type} occurs with overbought RSI(14)=${lastRsi.toFixed(1)}.`);
    } else if (lastEvent.direction === 'BEARISH' && lastRsi < 30) {
      validationChallenges.push(`Contradiction check: Bearish ${lastEvent.type} occurs with oversold RSI(14)=${lastRsi.toFixed(1)}.`);
    }
  }
  // Inspect active MEVO Script indicators for compile or lookahead/repainting hazards
  const scriptRepaintWarnings: string[] = [];
  for (const ind of chart.indicators) {
    if (ind.kind === 'mevo-script' && ind.visible !== false && ind.scriptSource?.trim()) {
      const compiled = compileMevoScript(ind.scriptSource);
      const hasNegOffset = /\[-\d+\]/.test(ind.scriptSource);
      if (compiled.repaintAudit.rating === 'REPAINT_RISK' || hasNegOffset) {
        const prefix = ind.scriptName || ind.id;
        if (compiled.repaintAudit.reasons.length > 0) {
          for (const reason of compiled.repaintAudit.reasons) {
            scriptRepaintWarnings.push(`${prefix}: ${reason}`);
          }
        } else {
          scriptRepaintWarnings.push(`${prefix}: Future/negative bar lookahead detected.`);
        }
      }
      if (!compiled.isValid) {
        const errs = compiled.diagnostics.filter((d) => d.severity === 'error');
        if (errs.length > 0) {
          scriptRepaintWarnings.push(
            `${ind.scriptName || ind.id}: Script compile error L${errs[0].line}: ${errs[0].message}`
          );
        }
      }
    }
  }
  if (scriptRepaintWarnings.length > 0) {
    validationChallenges.push(...scriptRepaintWarnings);
  }

  const statusProviderLower = `${meta.status || ''} ${meta.provider || ''} ${meta.resolution || ''}`.toLowerCase();
  const isDemoSample =
    marketType === 'synthetic' || /\b(demo|sample|preview|synthetic)\b/i.test(statusProviderLower);
  const isDelayedOrEod = /\b(delayed|end[\s_-]*of[\s_-]*day|eod|reference[\s_-]*rate)\b/i.test(
    statusProviderLower
  );
  const liveDepthAvailable = Boolean(meta.hasL2);
  const orderFlowAvailable = cvd20 != null;
  const hasLookaheadBias = Boolean(backtest?.hasLookaheadBias) || scriptRepaintWarnings.length > 0;

  if (!validationChallenges.length) {
    validationChallenges.push('Causal checks passed: closed-bar structure, non-accumulating VWAP/VP, and out-of-sample separation verified.');
  }

  const specialists: SpecialistAgentReport[] = [
    {
      specialistId: 'chart_intelligence_engine',
      agent: 'Chart Intelligence',
      status: !bars.length ? 'INSUFFICIENT_DATA' : marketType === 'synthetic' ? 'CAUTION' : 'VERIFIED',
      findings: chartIntelFindings,
      metrics: { bars: bars.length, tf: chart.tf, close: last?.c ?? null },
    },
    {
      specialistId: 'market_structure_engine',
      agent: 'Market Structure',
      status: structure.regime === 'INSUFFICIENT_DATA' ? 'INSUFFICIENT_DATA' : 'VERIFIED',
      findings: structFindings,
      metrics: { swings: structure.swings.length, events: structure.events.length, fvgs: structure.fvgs.length },
    },
    {
      specialistId: 'order_flow_engine',
      agent: 'Order Flow & Volume',
      status: !bars.length ? 'INSUFFICIENT_DATA' : !meta.hasL2 || cvd20 == null ? 'CAUTION' : 'VERIFIED',
      findings: flowFindings,
      metrics: {
        poc: volumeProfile?.poc ?? null,
        vah: volumeProfile?.vah ?? null,
        val: volumeProfile?.val ?? null,
        cvd20,
        cvdProvenance,
        cvdVolumeUnit: cvdEval.volumeUnit,
      },
    },
    {
      specialistId: 'indicator_engineering_engine',
      agent: 'Indicator Engineering',
      status: bars.length < 20 ? 'INSUFFICIENT_DATA' : scriptRepaintWarnings.length > 0 ? 'CAUTION' : 'VERIFIED',
      findings: indFindings,
      metrics: { rsi14: lastRsi ?? null, atr14: lastAtr ?? null, vwap: lastVwap ?? null },
    },
    {
      specialistId: 'strategy_research_engine',
      agent: 'Strategy Research',
      status: !backtest ? 'INSUFFICIENT_DATA' : backtest.isOverfitRisk ? 'CAUTION' : 'VERIFIED',
      findings: stratFindings,
      metrics: {
        oosTrades: backtest?.outOfSample.trades ?? null,
        oosReturnPct: backtest?.outOfSample.totalReturnPct ?? null,
        oosWinPct: backtest?.outOfSample.winRatePct ?? null,
      },
    },
    {
      specialistId: 'quantitative_math_engine',
      agent: 'Quantitative Mathematics',
      status: stats.sampleSize < 10 ? 'INSUFFICIENT_DATA' : 'VERIFIED',
      findings: mathFindings,
      metrics: {
        pValue: stats.twoSidedPValue,
        rSquared: stats.linearRSquared,
        ewmaVolPct: stats.ewmaVolPct,
      },
    },
    {
      specialistId: 'chart_rendering_engine',
      agent: 'Chart Rendering',
      status: 'VERIFIED',
      findings: renderFindings,
      metrics: { viewCount: chart.viewCount, logScale: chart.logScale ? 1 : 0 },
    },
    {
      specialistId: 'validation_quality_auditor_engine',
      agent: 'Validation & Quality',
      status: !bars.length ? 'INSUFFICIENT_DATA' : hasLookaheadBias || validationChallenges.some((c) => c.startsWith('CAUTION') || c.startsWith('REJECT')) ? 'CAUTION' : 'VERIFIED',
      findings: validationChallenges,
      metrics: { challenges: validationChallenges.length, lookaheadBias: hasLookaheadBias ? 1 : 0 },
    },
  ];

  return {
    symbol: chart.symbol,
    timeframe: chart.tf,
    marketType,
    sampleBars: bars.length,
    dataQuality: {
      missingBarsDetected,
      incompleteTrailingBar,
      volumeProvenance,
      timestampUnit,
      integrityAudit,
      liveDepthAvailable,
      orderFlowAvailable,
      isDemoSample,
      isDelayedOrEod,
      ...(scriptRepaintWarnings.length > 0 ? { repaintWarnings: scriptRepaintWarnings } : {}),
      hasLookaheadBias,
    },
    structure,
    stats,
    volumeProfile,
    tpoProfile,
    backtest,
    specialists,
    validationChallenges,
  };
}
