/**
 * MEVO CHARTS AI — Read-Only Research Tool Executor
 *
 * Executes deterministic, strictly read-only historical research, pattern recognition,
 * market structure, regime, analogue matching, signal evaluation, and offline strategy
 * builder tools on behalf of MEVO AI's iterative tool-calling loop.
 * Never mutates active chart indicators, drawings, overlays, settings, or live accounts.
 */

import type { Bar, ChartConfig, MarketType, Timeframe } from '../../types/mevo.ts';
import { fetchMultiAssetBars, fetchMultiAssetCatalog } from '../multiAssetAdapter.ts';
import { detectCandlePatterns } from '../research/candlePatterns.ts';
import { detectChartPatterns } from '../research/chartPatterns.ts';
import {
  searchDatasetAnalogues,
  searchHistoricalAnalogues,
  type HistoricalSearchCriteria,
} from '../research/historicalMatcher.ts';
import {
  type HistoricalDataStore,
  sharedHistoricalDataStore,
} from '../research/historicalStore.ts';
import {
  classifyMarketRegimes,
  type DetailedMarketRegime,
} from '../research/marketRegime.ts';
import {
  analyzeMarketStructureIntelligence,
  type StructureConventionPreset,
} from '../research/marketStructureIntel.ts';
import type { ForwardHorizon } from '../research/outcomeResearch.ts';
import { evaluateCausalSignalPerformance } from '../research/signalEvaluation.ts';
import { buildAndEvaluateNaturalLanguageStrategy } from '../research/strategyBuilder.ts';
import type { AlertEngineManager } from '../alerts/manager.ts';
import type { MarketDataAdapter } from '../marketData.ts';
import type { MarketScannerEngine } from '../scanner/scannerEngine.ts';
import type { WatchlistRecord } from '../scanner/types.ts';
import type { ReplayInspectionSnapshot } from '../replay/types.ts';
import {
  executeTerminalReadOnlyToolCall,
  isReadOnlyTerminalTool,
} from './terminalToolExecutor.ts';

export interface ResearchToolExecutionResult {
  toolName: string;
  ok: boolean;
  summary: string;
  data: Record<string, unknown>;
}

const VALID_CONVENTIONS = new Set<StructureConventionPreset>([
  'smc_close_break',
  'ict_wick_or_close',
  'dow_swing_break',
]);

const VALID_HORIZONS = new Set<number>([1, 3, 5, 10, 20]);

function sanitizeHorizon(v: unknown, fallback: ForwardHorizon = 5): ForwardHorizon {
  const n = Number(v);
  if (VALID_HORIZONS.has(n)) return n as ForwardHorizon;
  return fallback;
}

function sanitizeMaxResults(v: unknown, fallback = 8, cap = 20): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(cap, Math.max(1, Math.round(n)));
}

async function resolveBarsSource(
  args: Record<string, unknown>,
  activeChart: ChartConfig,
  activeBars: Bar[],
  store: HistoricalDataStore
): Promise<{
  bars: Bar[];
  symbol: string;
  timeframe: Timeframe;
  marketType: MarketType;
  sourceLabel: string;
  datasetId?: string;
  isSyntheticData: boolean;
  evidenceEligible: boolean;
}> {
  const datasetId = typeof args.datasetId === 'string' && args.datasetId.trim() ? args.datasetId.trim() : undefined;
  if (datasetId) {
    const ds = await store.getDataset(datasetId);
    if (ds && ds.datasetKind === 'klines') {
      const bars = await store.loadBars(ds.id, { maxBars: 5000 });
      if (bars.length > 0) {
        const isSynthetic =
          ds.provenanceClass === 'synthetic_fixture' ||
          bars.some((b) => b.sourceLayer === 'synthetic' || b.volumeClass === 'SYNTHETIC_DEMO');
        return {
          bars,
          symbol: ds.symbol,
          timeframe: ds.timeframe,
          marketType: ds.marketType,
          sourceLabel: `persisted:${ds.id} (${ds.provenanceClass})`,
          datasetId: ds.id,
          isSyntheticData: isSynthetic,
          evidenceEligible: !isSynthetic,
        };
      }
    }
  }
  const symbolArg = typeof args.symbol === 'string' && args.symbol.trim() ? args.symbol.trim().toUpperCase() : undefined;
  const timeframeArg =
    typeof args.timeframe === 'string' && args.timeframe.trim()
      ? (args.timeframe.trim().toLowerCase() as Timeframe)
      : undefined;

  if (symbolArg && symbolArg.includes(':')) {
    try {
      const { meta, bars: multiBars } = await fetchMultiAssetBars({
        instrumentId: symbolArg,
        timeframe: timeframeArg || '1d',
        limit: 1000,
        adjusted: true,
        allowDemo: false,
      });
      if (multiBars.length > 0) {
        const isSynthetic =
          Boolean(meta.isDemoData) ||
          meta.sourceTier === 'demo_sample' ||
          multiBars.some((b) => b.sourceLayer === 'synthetic' || b.volumeClass === 'SYNTHETIC_DEMO');
        const mappedMarket: MarketType = meta.assetClass === 'crypto' ? 'spot' : meta.assetClass;
        return {
          bars: multiBars,
          symbol: meta.canonicalId,
          timeframe: (meta.timeframe as Timeframe) || '1d',
          marketType: mappedMarket,
          sourceLabel: `mevo_market_data:${meta.canonicalId} (${meta.freshnessLabel}, ${meta.currency}${meta.isReferenceRateOnly ? ', daily reference rate' : ''})`,
          isSyntheticData: isSynthetic,
          evidenceEligible: !isSynthetic,
        };
      }
    } catch {
      // Fall through cleanly to active chart bars
    }
  }

  const activeMarket = (activeChart.marketType || 'spot') as MarketType;
  const activeIsSynthetic =
    activeMarket === 'synthetic' ||
    (activeBars.length > 0 &&
      activeBars.every((b) => b.sourceLayer === 'synthetic' || b.volumeClass === 'SYNTHETIC_DEMO'));
  return {
    bars: activeBars,
    symbol: activeChart.symbol,
    timeframe: activeChart.tf,
    marketType: activeMarket,
    sourceLabel: activeIsSynthetic
      ? `DEMO_SAMPLE_ONLY:${activeChart.symbol}:${activeChart.tf}`
      : `active_chart:${activeChart.symbol}:${activeChart.tf}`,
    isSyntheticData: activeIsSynthetic,
    evidenceEligible: !activeIsSynthetic && activeBars.length > 0,
  };
}

/**
 * Executes a single read-only research tool call cleanly against active chart bars
 * and/or the durable `HistoricalDataStore`.
 */
export async function executeResearchToolCall(params: {
  toolName: string;
  args: Record<string, unknown>;
  chart: ChartConfig;
  bars: Bar[];
  store?: HistoricalDataStore;
  adapter?: MarketDataAdapter;
  scannerEngine?: MarketScannerEngine;
  alertManager?: AlertEngineManager | null;
  watchlists?: WatchlistRecord[];
  favorites?: string[];
  replaySnapshot?: ReplayInspectionSnapshot | null;
  signal?: AbortSignal;
}): Promise<ResearchToolExecutionResult> {
  const { toolName, args, chart, bars } = params;
  const store = params.store ?? sharedHistoricalDataStore;

  try {
    if (isReadOnlyTerminalTool(toolName)) {
      return await executeTerminalReadOnlyToolCall({
        toolName,
        args,
        chart,
        bars,
        adapter: params.adapter,
        scannerEngine: params.scannerEngine,
        alertManager: params.alertManager,
        watchlists: params.watchlists,
        favorites: params.favorites,
        replaySnapshot: params.replaySnapshot ?? null,
        signal: params.signal,
      });
    }

    if (toolName === 'query_historical_datasets') {
      const symbol = typeof args.symbol === 'string' && args.symbol.trim() ? args.symbol.trim().toUpperCase() : undefined;
      const marketType =
        args.marketType === 'spot' || args.marketType === 'usdm' || args.marketType === 'coinm'
          ? args.marketType
          : undefined;
      const timeframe = typeof args.timeframe === 'string' && args.timeframe.trim() ? (args.timeframe.trim() as Timeframe) : undefined;
      const excludeSynthetic = Boolean(args.excludeSynthetic);

      const datasets = await store.listDatasets({
        symbol,
        marketType,
        timeframe,
        excludeSynthetic,
      });
      const storage = await store.getStorageEstimate();
      let multiAssetItems: Awaited<ReturnType<typeof fetchMultiAssetCatalog>> = [];
      try {
        multiAssetItems = await fetchMultiAssetCatalog({
          query: symbol || undefined,
          limit: 40,
        });
      } catch {
        multiAssetItems = [];
      }

      return {
        toolName,
        ok: true,
        summary: `Found ${multiAssetItems.length} MEVO Market Data instrument(s) and ${datasets.length} local cached dataset(s).`,
        data: {
          datasetCount: datasets.length,
          multiAssetInstrumentCount: multiAssetItems.length,
          multiAssetInstruments: multiAssetItems.slice(0, 25).map((item) => ({
            canonicalId: item.canonicalId,
            symbol: item.symbol,
            name: item.name,
            assetClass: item.assetClass,
            exchange: item.exchangeLabel,
            currency: item.currency,
            freshnessLabel: item.freshnessLabel,
            isReferenceRateOnly: item.isReferenceRateOnly,
            storedBarCount: item.storedBarCount,
            latestBarIso: item.latestBarTimestampMs ? new Date(item.latestBarTimestampMs).toISOString() : null,
            supportedTimeframes: item.supportedTimeframes,
          })),
          datasets: datasets.slice(0, 20).map((d) => ({
            id: d.id,
            datasetKind: d.datasetKind,
            symbol: d.symbol,
            marketType: d.marketType,
            timeframe: d.timeframe,
            recordCount: d.recordCount,
            startIso: d.startTimestampMs ? new Date(d.startTimestampMs).toISOString() : null,
            endIso: d.endTimestampMs ? new Date(d.endTimestampMs).toISOString() : null,
            provenanceClass: d.provenanceClass,
            dataQualityStatus: d.dataQualityStatus,
            missingCandleCount: d.missingCandleCount,
          })),
          storageBackend: storage.backend,
        },
      };
    }

    if (toolName === 'detect_candle_patterns') {
      const src = await resolveBarsSource(args, chart, bars, store);
      const patternFilter = typeof args.patternKey === 'string' && args.patternKey.trim() ? args.patternKey.trim().toLowerCase() : null;
      const limit = sanitizeMaxResults(args.maxResults, 10, 25);
      const report = detectCandlePatterns(src.bars, { includeDevelopingTrailingBar: true });
      const filtered = patternFilter
        ? report.detections.filter((d) => d.patternKey.toLowerCase().includes(patternFilter))
        : report.latestPatterns;

      const isDemo = src.isSyntheticData;
      return {
        toolName,
        ok: true,
        summary: `${isDemo ? '[DEMO/SAMPLE DATA — NOT REAL MARKET EVIDENCE] ' : ''}Scanned ${report.closedBarCount} closed bars on ${src.symbol} (${src.timeframe}); found ${report.detections.length} causal candle pattern(s).`,
        data: {
          source: src.sourceLabel,
          isSyntheticData: isDemo,
          evidenceEligible: src.evidenceEligible,
          ...(isDemo ? { evidenceWarning: 'Synthetic sample preview data cannot be used as real-market evidence.' } : {}),
          symbol: src.symbol,
          timeframe: src.timeframe,
          barCount: report.barCount,
          closedBarCount: report.closedBarCount,
          noLookaheadGuaranteed: report.noLookaheadGuaranteed,
          countsByPattern: report.countsByPattern,
          patterns: filtered.slice(-limit).map((p) => ({
            patternKey: p.patternKey,
            name: p.name,
            bias: p.bias,
            status: p.status,
            endIndex: p.endIndex,
            isoUtc: new Date(p.tEnd).toISOString(),
            priorContext: p.priorContext,
            evidence: p.evidence,
            caveats: p.contextualCaveats,
          })),
        },
      };
    }

    if (toolName === 'detect_chart_patterns') {
      const src = await resolveBarsSource(args, chart, bars, store);
      const typeFilter = typeof args.patternType === 'string' && args.patternType.trim() ? args.patternType.trim().toLowerCase() : null;
      const limit = sanitizeMaxResults(args.maxResults, 8, 20);
      const report = detectChartPatterns(src.bars, { includeDeveloping: true });
      const filtered = typeFilter
        ? report.detections.filter((d) => d.patternType.toLowerCase().includes(typeFilter))
        : report.activeOrRecent;

      const isDemo = src.isSyntheticData;
      return {
        toolName,
        ok: true,
        summary: `${isDemo ? '[DEMO/SAMPLE DATA — NOT REAL MARKET EVIDENCE] ' : ''}Scanned ${report.closedBarCount} closed bars on ${src.symbol} (${src.timeframe}); detected ${report.detections.length} causal chart formation(s).`,
        data: {
          source: src.sourceLabel,
          isSyntheticData: isDemo,
          evidenceEligible: src.evidenceEligible,
          ...(isDemo ? { evidenceWarning: 'Synthetic sample preview data cannot be used as real-market evidence.' } : {}),
          symbol: src.symbol,
          timeframe: src.timeframe,
          closedBarCount: report.closedBarCount,
          noLookaheadGuaranteed: report.noLookaheadGuaranteed,
          countsByType: report.countsByType,
          patterns: filtered.slice(-limit).map((d) => ({
            patternType: d.patternType,
            displayName: d.displayName,
            category: d.category,
            direction: d.direction,
            status: d.status,
            tStartIso: new Date(d.tStart).toISOString(),
            tEndIso: new Date(d.tEnd).toISOString(),
            keyLevels: d.keyLevels,
            invalidationLevel: d.invalidationLevel,
            invalidationRule: d.invalidationRule,
            evidence: d.evidence,
            caveats: d.caveats,
          })),
        },
      };
    }

    if (toolName === 'inspect_market_structure') {
      const src = await resolveBarsSource(args, chart, bars, store);
      const rawConv = typeof args.convention === 'string' ? args.convention.trim() : 'smc_close_break';
      const convention: StructureConventionPreset = VALID_CONVENTIONS.has(rawConv as StructureConventionPreset)
        ? (rawConv as StructureConventionPreset)
        : 'smc_close_break';

      const report = analyzeMarketStructureIntelligence(src.bars, { convention });
      const isDemo = src.isSyntheticData;
      return {
        toolName,
        ok: true,
        summary: `${isDemo ? '[DEMO/SAMPLE DATA — NOT REAL MARKET EVIDENCE] ' : ''}Market structure (${convention}) on ${src.symbol} (${src.timeframe}): bias=${report.bias}, regime=${report.regime}, ${report.events.length} structural event(s).`,
        data: {
          source: src.sourceLabel,
          isSyntheticData: isDemo,
          evidenceEligible: src.evidenceEligible,
          ...(isDemo ? { evidenceWarning: 'Synthetic sample preview data cannot be used as real-market evidence.' } : {}),
          symbol: src.symbol,
          timeframe: src.timeframe,
          conventionUsed: report.conventionUsed,
          conventionDescription: report.conventionDescription,
          bias: report.bias,
          regime: report.regime,
          premiumDiscount: report.premiumDiscount,
          recentEvents: report.structureTimeline.slice(-10).map((e) => ({
            barIndex: e.barIndex,
            isoUtc: new Date(e.t).toISOString(),
            event: e.event,
            classification: e.classification,
            direction: e.direction,
            level: e.level,
          })),
          equalHighs: report.equalHighs.slice(-6),
          equalLows: report.equalLows.slice(-6),
          buySideLiquidity: report.buySideLiquidity.slice(-6),
          sellSideLiquidity: report.sellSideLiquidity.slice(-6),
          breakerBlocksCount: report.breakerBlocks.length,
          mitigationBlocksCount: report.mitigationBlocks.length,
          supplyZonesCount: report.supplyZones.length,
          demandZonesCount: report.demandZones.length,
          inducementLevelsCount: report.inducementLevels.length,
          unconfirmedPivotsCount: report.unconfirmedCandidatePivots.length,
        },
      };
    }

    if (toolName === 'inspect_market_regime') {
      const src = await resolveBarsSource(args, chart, bars, store);
      const report = classifyMarketRegimes(src.bars);
      const isDemo = src.isSyntheticData;
      return {
        toolName,
        ok: true,
        summary: `${isDemo ? '[DEMO/SAMPLE DATA — NOT REAL MARKET EVIDENCE] ' : ''}Current regime on ${src.symbol} (${src.timeframe}): ${report.currentRegime} (${report.barCount} closed bars analyzed).`,
        data: {
          source: src.sourceLabel,
          isSyntheticData: isDemo,
          evidenceEligible: src.evidenceEligible,
          ...(isDemo ? { evidenceWarning: 'Synthetic sample preview data cannot be used as real-market evidence.' } : {}),
          symbol: src.symbol,
          timeframe: src.timeframe,
          barCount: report.barCount,
          currentRegime: report.currentRegime,
          currentSecondaryFlags: report.currentSecondaryFlags,
          currentExplanation: report.currentExplanation,
          countsByRegime: report.countsByRegime,
          recentTransitions: report.transitions.slice(-8).map((t) => ({
            barIndex: t.barIndex,
            isoUtc: new Date(t.t).toISOString(),
            fromRegime: t.fromRegime,
            toRegime: t.toRegime,
          })),
          breakdown: report.breakdown,
          noLookaheadGuaranteed: report.noLookaheadGuaranteed,
        },
      };
    }

    if (toolName === 'search_historical_analogues') {
      const criteria: HistoricalSearchCriteria = {
        ...(typeof args.candlePatternKey === 'string' && args.candlePatternKey.trim()
          ? { candlePatternKey: args.candlePatternKey.trim() }
          : {}),
        ...(typeof args.chartPatternType === 'string' && args.chartPatternType.trim()
          ? { chartPatternType: args.chartPatternType.trim() }
          : {}),
        ...(typeof args.regime === 'string' && args.regime.trim()
          ? { regime: args.regime.trim() as DetailedMarketRegime }
          : {}),
        ...(typeof args.closeAboveBbUpper === 'boolean' ? { closeAboveBbUpper: args.closeAboveBbUpper } : {}),
        ...(typeof args.closeBelowBbLower === 'boolean' ? { closeBelowBbLower: args.closeBelowBbLower } : {}),
        ...(typeof args.rsiFalling === 'boolean' ? { rsiFalling: args.rsiFalling } : {}),
        ...(typeof args.rsiRising === 'boolean' ? { rsiRising: args.rsiRising } : {}),
        ...(typeof args.rsiMin === 'number' && Number.isFinite(args.rsiMin) ? { rsiMin: args.rsiMin } : {}),
        ...(typeof args.rsiMax === 'number' && Number.isFinite(args.rsiMax) ? { rsiMax: args.rsiMax } : {}),
        ...(typeof args.volumeRising === 'boolean' ? { volumeRising: args.volumeRising } : {}),
        ...(args.structureEventType === 'BOS' ||
        args.structureEventType === 'CHoCH' ||
        args.structureEventType === 'MSS' ||
        args.structureEventType === 'FALSE_BREAKOUT'
          ? { structureEventType: args.structureEventType }
          : {}),
        ...(args.expectedDirection === 'BULLISH' ||
        args.expectedDirection === 'BEARISH' ||
        args.expectedDirection === 'NEUTRAL'
          ? { expectedDirection: args.expectedDirection }
          : {}),
        maxResults: sanitizeMaxResults(args.maxResults, 8, 15),
      };

      const datasetId = typeof args.datasetId === 'string' && args.datasetId.trim() ? args.datasetId.trim() : undefined;
      let report = datasetId
        ? await searchDatasetAnalogues(criteria, { datasetId, store })
        : null;

      if (!report) {
        report = searchHistoricalAnalogues(bars, criteria, {
          instrument: chart.symbol,
          timeframe: chart.tf,
          marketType: (chart.marketType || 'spot') as MarketType,
          dataProvenance: 'active_chart_loaded_bars',
        });
      }

      return {
        toolName,
        ok: true,
        summary: `Scanned ${report.totalClosedBarsScanned} closed bars; found ${report.totalMatchesFound} historical analogue(s).`,
        data: {
          instrument: report.instrument ?? chart.symbol,
          timeframe: report.timeframe ?? chart.tf,
          datasetId: report.datasetId ?? null,
          dataProvenance: report.dataProvenance ?? 'active_chart_loaded_bars',
          similarityMethodology: report.similarityMethodology,
          totalClosedBarsScanned: report.totalClosedBarsScanned,
          totalMatchesFound: report.totalMatchesFound,
          dominantRegime: report.dominantRegime,
          regimeConcentrationPct: report.regimeConcentrationPct,
          aggregateOutcomes: report.aggregateOutcomes,
          examples: report.returnedExamples.slice(0, 6).map((ex) => ({
            isoUtc: ex.isoUtc,
            close: ex.close,
            similarityScore: ex.similarityScore,
            regime: ex.regime,
            rsi14: ex.rsi14,
            candlePatterns: ex.candlePatterns,
            structureEvents: ex.structureEvents,
            forwardReturn5: ex.outcome?.horizons?.[5]?.forwardReturnPct ?? null,
          })),
          unbiasedSamplingNote: report.unbiasedSamplingNote,
          statisticalCaveats: report.statisticalCaveats,
        },
      };
    }

    if (toolName === 'evaluate_signal_history') {
      const src = await resolveBarsSource(args, chart, bars, store);
      const patternKey = typeof args.patternKey === 'string' && args.patternKey.trim() ? args.patternKey.trim().toLowerCase() : null;
      const horizonBars = sanitizeHorizon(args.horizonBars, 5);
      const direction: 'BULLISH' | 'BEARISH' = args.direction === 'BEARISH' ? 'BEARISH' : 'BULLISH';

      const scan = detectCandlePatterns(src.bars, { includeDevelopingTrailingBar: false });
      const matching = scan.detections.filter((d) => {
        if (patternKey) return d.patternKey.toLowerCase().includes(patternKey);
        return d.bias === direction;
      });
      const triggers = matching.map((m) => ({ barIndex: m.endIndex }));
      const label = patternKey ? `candle:${patternKey}` : `causal_${direction.toLowerCase()}_candle_signals`;

      const report = evaluateCausalSignalPerformance({
        signalName: label,
        bars: src.bars,
        triggers,
        direction,
        horizonBars,
      });

      const isDemo = src.isSyntheticData;
      return {
        toolName,
        ok: true,
        summary: isDemo
          ? `Refused to evaluate "${label}" as verified market evidence because active bars are Demo / Sample Data.`
          : `Evaluated ${report.positiveSignals} trigger(s) for "${label}" (h=${horizonBars}): ${report.qualitativeEvidence}, Student's t p=${report.twoSidedPValue ?? 'N/A'}.`,
        data: {
          source: src.sourceLabel,
          isSyntheticData: isDemo,
          evidenceEligible: src.evidenceEligible,
          ...(isDemo
            ? { evidenceWarning: 'Synthetic sample preview data cannot be used as real-market signal performance evidence.' }
            : {}),
          ...report,
        },
      };
    }

    if (toolName === 'build_strategy_research') {
      const promptText =
        typeof args.prompt === 'string' && args.prompt.trim()
          ? args.prompt.trim()
          : '';
      const src = await resolveBarsSource(args, chart, bars, store);
      const bundle = buildAndEvaluateNaturalLanguageStrategy({
        promptText,
        structuredSpec: args.structuredSpec,
        bars: src.bars,
        symbol: src.symbol,
        timeframe: src.timeframe,
        marketType: src.marketType,
        startingCapital:
          typeof args.startingCapital === 'number' && Number.isFinite(args.startingCapital)
            ? args.startingCapital
            : 10_000,
      });

      const scriptErrors = bundle.mevoScriptCompiled?.diagnostics.filter((d) => d.severity === 'error') ?? [];
      const isDemo = src.isSyntheticData;
      return {
        toolName,
        ok: true,
        summary: bundle.intent.needsClarification
          ? `Clarification needed before simulating strategy (${bundle.intent.missingElements.join(', ')}).`
          : `${isDemo ? '[DEMO/SAMPLE DATA — NOT REAL MARKET EVIDENCE] ' : ''}Built "${bundle.intent.family}" offline study: scriptErrors=${scriptErrors.length}, trades=${bundle.backtestReport?.totalTrades ?? 0}, netReturn=${bundle.backtestReport ? `${bundle.backtestReport.netReturnPct.toFixed(2)}%` : 'N/A'}.`,
        data: {
          source: src.sourceLabel,
          isSyntheticData: isDemo,
          evidenceEligible: src.evidenceEligible,
          ...(isDemo
            ? { evidenceWarning: 'Backtest executed on synthetic sample preview data; results are NOT valid market evidence.' }
            : {}),
          intent: bundle.intent,
          mevoScriptCompileErrors: scriptErrors,
          mevoScriptSource: bundle.mevoScriptSource,
          backtestSummary: bundle.backtestReport
            ? {
                netReturnPct: bundle.backtestReport.netReturnPct,
                maxDrawdownPct: bundle.backtestReport.maxDrawdownPct,
                winRatePct: bundle.backtestReport.winRatePct,
                profitFactor: bundle.backtestReport.profitFactor,
                sharpeRatio: bundle.backtestReport.sharpeRatio,
                totalTrades: bundle.backtestReport.totalTrades,
              }
            : null,
          buyAndHoldBaseline: bundle.buyAndHoldBaseline,
          walkForwardFolds: bundle.walkForwardReport?.folds.length ?? 0,
          monteCarloSummary: bundle.monteCarloReport
            ? {
                iterationsCompleted: bundle.monteCarloReport.iterationsCompleted,
                riskOfRuinPct: bundle.monteCarloReport.riskOfRuinPct,
                probabilityPositivePct: bundle.monteCarloReport.probabilityPositivePct,
              }
            : null,
          limitations: bundle.limitations,
          honestScopeDisclosure: bundle.honestScopeDisclosure,
        },
      };
    }

    return {
      toolName,
      ok: false,
      summary: `Unknown research tool "${toolName}".`,
      data: { error: `Unsupported read-only research tool "${toolName}".` },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      toolName,
      ok: false,
      summary: `Research tool "${toolName}" failed: ${msg}`,
      data: { error: msg },
    };
  }
}
