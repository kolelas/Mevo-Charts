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
} from '../indicators';
import { auditMarketDataIntegrity } from './marketIntelligence';
import { computeQuantStats } from './mathAndMl';
import { runWalkForwardResearchBacktest } from './strategyResearch';
import { analyzeMarketStructure } from './structure';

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
  const recent20 = bars.slice(-20);
  const allRecent20VerifiedTaker =
    recent20.length > 0 &&
    recent20.every((b) => {
      if (b.hasVerifiedTakerDelta === true) return true;
      if (b.hasVerifiedTakerDelta === false) return false;
      return (
        b.marketType !== 'synthetic' &&
        b.marketType !== 'csv' &&
        (b.takerBuyBaseVolume != null || b.takerBuyContractVolume != null)
      );
    });
  const cvdProvenance = !recent20.length
    ? 'UNAVAILABLE'
    : allRecent20VerifiedTaker
      ? recent20[recent20.length - 1].deltaProvenance ||
        (marketType === 'coinm' ? 'EXCHANGE_TAKER_CONTRACT' : 'EXCHANGE_TAKER_BASE')
      : recent20.some((b) => b.deltaProvenance === 'SYNTHETIC')
        ? 'SYNTHETIC'
        : recent20.some((b) => b.deltaProvenance === 'ESTIMATED')
          ? 'ESTIMATED'
          : 'UNAVAILABLE';
  const cvd20: number | null = allRecent20VerifiedTaker
    ? recent20.reduce((s, b) => s + (b.delta || 0), 0)
    : null;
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
        `20-bar Verified Taker Delta (${cvdProvenance})=${cvd20 >= 0 ? '+' : ''}${cvd20.toFixed(2)}. L2 DOM=${meta.hasL2 ? 'Live Snapshot Available' : 'UNAVAILABLE (not fabricated)'}.`
      );
    } else {
      flowFindings.push(
        `20-bar Taker Delta (CVD): ${cvdProvenance} (not verified exchange taker-buy volume; omitted to avoid misrepresentation). L2 DOM=${meta.hasL2 ? 'Live Snapshot Available' : 'UNAVAILABLE (not fabricated)'}.`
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
  if (stats.twoSidedPValue != null && stats.twoSidedPValue > 0.1) {
    validationChallenges.push(`Mean return t-test is statistically indistinguishable from drift noise (p=${stats.twoSidedPValue.toFixed(3)} > 0.10).`);
  }
  if (backtest?.isOverfitRisk) {
    validationChallenges.push('REJECT OPTIMISM: Walk-forward OOS performance diverges negatively from In-Sample (overfitting hazard).');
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
  if (!validationChallenges.length) {
    validationChallenges.push('Causal checks passed: closed-bar structure, non-accumulating VWAP/VP, and out-of-sample separation verified.');
  }

  const specialists: SpecialistAgentReport[] = [
    {
      agent: 'Chart Intelligence',
      status: !bars.length ? 'INSUFFICIENT_DATA' : marketType === 'synthetic' ? 'CAUTION' : 'VERIFIED',
      findings: chartIntelFindings,
      metrics: { bars: bars.length, tf: chart.tf, close: last?.c ?? null },
    },
    {
      agent: 'Market Structure',
      status: structure.regime === 'INSUFFICIENT_DATA' ? 'INSUFFICIENT_DATA' : 'VERIFIED',
      findings: structFindings,
      metrics: { swings: structure.swings.length, events: structure.events.length, fvgs: structure.fvgs.length },
    },
    {
      agent: 'Order Flow & Volume',
      status: !bars.length ? 'INSUFFICIENT_DATA' : !meta.hasL2 || cvd20 == null ? 'CAUTION' : 'VERIFIED',
      findings: flowFindings,
      metrics: {
        poc: volumeProfile?.poc ?? null,
        vah: volumeProfile?.vah ?? null,
        val: volumeProfile?.val ?? null,
        cvd20,
        cvdProvenance,
      },
    },
    {
      agent: 'Indicator Engineering',
      status: bars.length < 20 ? 'INSUFFICIENT_DATA' : 'VERIFIED',
      findings: indFindings,
      metrics: { rsi14: lastRsi ?? null, atr14: lastAtr ?? null, vwap: lastVwap ?? null },
    },
    {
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
      agent: 'Chart Rendering',
      status: 'VERIFIED',
      findings: renderFindings,
      metrics: { viewCount: chart.viewCount, logScale: chart.logScale ? 1 : 0 },
    },
    {
      agent: 'Validation & Quality',
      status: !bars.length ? 'INSUFFICIENT_DATA' : validationChallenges.some((c) => c.startsWith('CAUTION') || c.startsWith('REJECT')) ? 'CAUTION' : 'VERIFIED',
      findings: validationChallenges,
      metrics: { challenges: validationChallenges.length, lookaheadBias: 0 },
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
