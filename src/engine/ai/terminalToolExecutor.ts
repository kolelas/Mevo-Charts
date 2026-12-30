/**
 * MEVO CHARTS AI — Full-Terminal Read-Only Tool Executor & Validated Mutation Helpers
 *
 * Connects MEVO AI's 6 additive specialist skills directly to the real, existing
 * MEVO terminal engines (Alerts, Market Scanner, Multi-Asset Catalog, Trading Journal,
 * Economic Calendar, Fundamentals, Order-Flow, Intelligence Hub, and Workspaces/Settings/Docking).
 *
 * Strictly enforces:
 *   - Read-only inspection tools never mutate storage, charts, or external state.
 *   - Non-chart mutation helpers (`executeManageAlertAction`, `executeLogJournalEntryAction`,
 *     `executeManageWorkspaceSettingsAction`) are confirmation-gated upstream via
 *     `doesActionRequireApproval(...) === true` and validate strictly against real module schemas.
 *   - Zero fabricated prices, trades, scan results, live funding rates, or L2/CVD feeds.
 *   - Explicit `baseline_snapshot` / `2024-12-20` disclosure for baseline fundamentals records.
 *   - Strict `UNAVAILABLE` disclosure for CVD/taker delta/Footprint/L2 DOM on FX, equities,
 *     synthetic, or bars without verified taker-volume provenance.
 */

import type { Bar, ChartConfig, MarketType, Timeframe } from '../../types/mevo.ts';
import {
  ALERT_CONDITION_CATALOG,
  createConditionGroup,
  createConditionLeaf,
  createQuickPriceAlert,
} from '../alerts/catalog.ts';
import { LocalAlertStorageAdapter } from '../alerts/storage.ts';
import type { AlertConditionId, AlertStatus, InstitutionalAlert } from '../alerts/types.ts';
import {
  listSupportedConditionIds,
  validateAlertDefinition,
} from '../alerts/validator.ts';
import { calendarEngineManager } from '../calendar/manager.ts';
import {
  loadCalendarEventAlerts,
  loadCalendarFilters,
  loadEventNotes,
} from '../calendar/storage.ts';
import {
  DOCKABLE_MODULE_META,
  loadDockingStates,
  saveDockingStates,
  type DockLocation,
  type DockableModuleId,
} from '../docking/dockingManager.ts';
import {
  calculateRealPolicyRate,
  calculateYieldSpreadBps,
  evaluateEquityValuation,
  evaluateSupplyOverhang,
} from '../fundamentals/calculator.ts';
import {
  describeFundingDisplayState,
  fundamentalDataProvider,
  isSnapshotDatePast,
} from '../fundamentals/providers.ts';
import { loadFundamentalNotes } from '../fundamentals/storage.ts';
import { calcTpoMarketProfile, calcVolumeProfile } from '../indicators.ts';
import { loadResearchPackages } from '../intelligence/researchPackages.ts';
import {
  computeJournalAnalytics,
  recalculateTradeMetrics,
} from '../journal/calculations.ts';
import {
  DEFAULT_JOURNAL_FILTER,
  filterAndSortJournalTrades,
  generateJournalId,
  loadJournalNotes,
  loadJournalTrades,
  saveJournalNotes,
  saveJournalTrades,
  validateJournalTrade,
} from '../journal/storage.ts';
import {
  JOURNAL_SCHEMA_VERSION,
  type JournalStandaloneNote,
  type JournalTradeRecord,
  type TradeClassification,
  type TradeDirection,
} from '../journal/types.ts';
import { fetchMultiAssetCatalog } from '../multiAssetAdapter.ts';
import { METRIC_CATALOG, evaluateFilterGroup } from '../scanner/filters.ts';
import { computeScannerMetrics } from '../scanner/metrics.ts';
import {
  loadScanHistory,
  loadScans,
  loadWatchlists,
} from '../scanner/storage.ts';
import {
  BUILTIN_RANKING_PROFILES,
  BUILTIN_SCAN_TEMPLATES,
} from '../scanner/templates.ts';
import type { ScanDefinition } from '../scanner/types.ts';
import {
  LocalStorageSettingsRepository,
  LocalStorageWorkspaceRepository,
} from '../storage.ts';
import { loadChartTemplates } from '../templates.ts';

export interface TerminalToolExecutionResult {
  toolName: string;
  ok: boolean;
  summary: string;
  data: Record<string, unknown>;
}

export const READONLY_TERMINAL_TOOL_NAMES = new Set<string>([
  'inspect_alerts',
  'inspect_scanner_state',
  'run_market_scanner',
  'discover_instruments',
  'query_journal',
  'query_calendar_funding',
  'query_fundamentals',
  'inspect_orderflow_state',
  'inspect_intelligence_hub',
  'inspect_workspace_settings',
]);

export function isReadOnlyTerminalTool(name: string): boolean {
  return READONLY_TERMINAL_TOOL_NAMES.has(name);
}

function getSafeStorageAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

function detectBarVolumeProvenance(
  bars: Bar[],
  chart: ChartConfig
): {
  marketType: MarketType;
  isFxOrEquityOrCommodity: boolean;
  isSynthetic: boolean;
  hasVerifiedTakerVolume: boolean;
  orderFlowStatus: 'AVAILABLE' | 'PARTIAL_BAR_APPROX' | 'UNAVAILABLE';
  reason: string;
} {
  const marketType = (chart.marketType || 'spot') as MarketType;
  const isFxOrEquityOrCommodity =
    marketType === 'forex' || marketType === 'equity' || marketType === 'commodity';
  const isSynthetic =
    marketType === 'synthetic' ||
    (bars.length > 0 &&
      bars.every((b) => b.sourceLayer === 'synthetic' || b.volumeClass === 'SYNTHETIC_DEMO'));

  if (isSynthetic) {
    return {
      marketType,
      isFxOrEquityOrCommodity,
      isSynthetic: true,
      hasVerifiedTakerVolume: false,
      orderFlowStatus: 'UNAVAILABLE',
      reason:
        'UNAVAILABLE: Active series is synthetic/demo preview data. CVD, taker delta, Footprint, and L2 DOM are never derived from synthetic bars.',
    };
  }

  if (isFxOrEquityOrCommodity) {
    return {
      marketType,
      isFxOrEquityOrCommodity: true,
      isSynthetic: false,
      hasVerifiedTakerVolume: false,
      orderFlowStatus: 'UNAVAILABLE',
      reason: `UNAVAILABLE: ${marketType.toUpperCase()} feeds do not provide exchange L1 taker buy/sell aggressor volume, Footprint trades, or L2 DOM depth.`,
    };
  }

  if (!bars.length) {
    return {
      marketType,
      isFxOrEquityOrCommodity: false,
      isSynthetic: false,
      hasVerifiedTakerVolume: false,
      orderFlowStatus: 'UNAVAILABLE',
      reason: 'UNAVAILABLE: No OHLCV bars are currently loaded on the active chart.',
    };
  }

  const takerBars = bars.filter(
    (b) =>
      b.volumeClass === 'ACTUAL_EXCHANGE_BASE' ||
      b.volumeClass === 'ACTUAL_EXCHANGE_CONTRACT' ||
      (typeof b.buyVol === 'number' &&
        typeof b.sellVol === 'number' &&
        Number.isFinite(b.buyVol) &&
        Number.isFinite(b.sellVol) &&
        b.buyVol + b.sellVol > 0 &&
        b.volumeClass !== 'SYNTHETIC_DEMO' &&
        b.volumeClass !== 'UNAVAILABLE')
  );

  if (takerBars.length > 0 && takerBars.length / bars.length >= 0.5) {
    return {
      marketType,
      isFxOrEquityOrCommodity: false,
      isSynthetic: false,
      hasVerifiedTakerVolume: true,
      orderFlowStatus: 'AVAILABLE',
      reason: `Verified taker buy/sell volume present on ${takerBars.length}/${bars.length} bars. Note: L2 DOM & live tape require an active browser WebSocket feed.`,
    };
  }

  const hasAnyVolume = bars.some((b) => typeof b.v === 'number' && b.v > 0);
  if (hasAnyVolume) {
    return {
      marketType,
      isFxOrEquityOrCommodity: false,
      isSynthetic: false,
      hasVerifiedTakerVolume: false,
      orderFlowStatus: 'PARTIAL_BAR_APPROX',
      reason:
        'UNAVAILABLE for verified CVD/taker delta/Footprint/L2 DOM (bars lack verified L1 taker buy/sell splits). Only bar-volume-weighted Volume Profile and TPO Market Profile estimates are available.',
    };
  }

  return {
    marketType,
    isFxOrEquityOrCommodity: false,
    isSynthetic: false,
    hasVerifiedTakerVolume: false,
    orderFlowStatus: 'UNAVAILABLE',
    reason: 'UNAVAILABLE: Loaded bars contain no usable volume or taker-delta data.',
  };
}

/**
 * Executes any of the 10 read-only full-terminal tools against real MEVO modules.
 */
export async function executeTerminalReadOnlyToolCall(params: {
  toolName: string;
  args: Record<string, unknown>;
  chart: ChartConfig;
  bars: Bar[];
}): Promise<TerminalToolExecutionResult> {
  const { toolName, args, chart, bars } = params;

  try {
    switch (toolName) {
      case 'inspect_alerts': {
        const storage = new LocalAlertStorageAdapter();
        const loaded = storage.loadAll();
        const statusFilter =
          typeof args.status === 'string' && args.status.trim()
            ? args.status.trim().toLowerCase()
            : undefined;
        const symbolFilter =
          typeof args.symbol === 'string' && args.symbol.trim()
            ? args.symbol.trim().toUpperCase()
            : undefined;
        const conditionQuery =
          typeof args.conditionQuery === 'string' && args.conditionQuery.trim()
            ? args.conditionQuery.trim().toLowerCase()
            : undefined;

        const filteredAlerts = loaded.alerts.filter((a) => {
          if (statusFilter && a.status.toLowerCase() !== statusFilter) return false;
          if (symbolFilter) {
            const targetSym = (a.target.symbol || '').toUpperCase();
            if (!targetSym.includes(symbolFilter)) return false;
          }
          return true;
        });

        const categoryCounts: Record<string, number> = {};
        for (const c of ALERT_CONDITION_CATALOG) {
          categoryCounts[c.category] = (categoryCounts[c.category] || 0) + 1;
        }
        const matchingConditions = conditionQuery
          ? ALERT_CONDITION_CATALOG.filter(
              (c) =>
                c.id.toLowerCase().includes(conditionQuery) ||
                c.label.toLowerCase().includes(conditionQuery) ||
                c.category.toLowerCase().includes(conditionQuery) ||
                c.description.toLowerCase().includes(conditionQuery)
            ).slice(0, 20)
          : ALERT_CONDITION_CATALOG.slice(0, 12);

        return {
          toolName,
          ok: true,
          summary: `Alerts: ${filteredAlerts.length} matching rule(s) (${loaded.alerts.length} total), ${loaded.history.length} trigger event(s), ${ALERT_CONDITION_CATALOG.length} supported condition types across ${Object.keys(categoryCounts).join('/')}.`,
          data: {
            storageAvailable: getSafeStorageAvailable(),
            ...(loaded.warning ? { storageWarning: loaded.warning } : {}),
            totalAlerts: loaded.alerts.length,
            matchingAlertCount: filteredAlerts.length,
            alerts: filteredAlerts.slice(0, 25).map((a) => ({
              id: a.id,
              name: a.name,
              status: a.status,
              priority: a.priority,
              symbol: a.target.symbol ?? null,
              marketType: a.target.marketType ?? null,
              mode: a.target.mode,
              frequency: a.frequency,
              triggerCount: a.triggerCount ?? 0,
              updatedAtIso: new Date(a.updatedAtMs).toISOString(),
            })),
            recentHistoryCount: loaded.history.length,
            recentHistory: loaded.history.slice(0, 10).map((h) => ({
              id: h.id,
              alertId: h.alertId,
              alertName: h.alertName,
              symbol: h.symbol,
              timeframe: h.timeframe,
              triggeredAtIso: new Date(h.triggeredAtMs).toISOString(),
            })),
            unreadNotifications: loaded.notifications.filter((n) => !n.read && !n.dismissed).length,
            conditionCatalogTotal: ALERT_CONDITION_CATALOG.length,
            conditionCategories: categoryCounts,
            supportedConditionIdsCount: listSupportedConditionIds().length,
            conditionsSample: matchingConditions.map((c) => ({
              id: c.id,
              category: c.category,
              label: c.label,
              needsThreshold: c.needsThreshold,
              needsPeriod: c.needsPeriod,
            })),
          },
        };
      }

      case 'inspect_scanner_state': {
        const scans = loadScans();
        const watchlists = loadWatchlists();
        const history = loadScanHistory();
        const categoryFilter =
          typeof args.category === 'string' && args.category.trim()
            ? args.category.trim().toLowerCase()
            : undefined;
        const metricsFiltered = categoryFilter
          ? METRIC_CATALOG.filter((m) => m.category.toLowerCase() === categoryFilter)
          : METRIC_CATALOG;

        return {
          toolName,
          ok: true,
          summary: `Scanner ready: ${BUILTIN_SCAN_TEMPLATES.length} built-in template(s), ${scans.length} saved scan(s), ${BUILTIN_RANKING_PROFILES.length} ranking profile(s), ${METRIC_CATALOG.length} metric field(s), ${watchlists.length} watchlist(s).`,
          data: {
            storageAvailable: getSafeStorageAvailable(),
            builtinTemplateCount: BUILTIN_SCAN_TEMPLATES.length,
            builtinTemplates: BUILTIN_SCAN_TEMPLATES.map((t) => ({
              id: t.id,
              name: t.name,
              timeframe: t.timeframe,
              universeMode: t.universeMode,
              description: t.description,
            })),
            savedScanCount: scans.length,
            savedScans: scans.slice(0, 15).map((s) => ({
              id: s.id,
              name: s.name,
              timeframe: s.timeframe,
              universeMode: s.universeMode,
              isTemplate: Boolean(s.isTemplate),
            })),
            rankingProfiles: BUILTIN_RANKING_PROFILES.map((p) => ({
              id: p.id,
              name: p.name,
              description: p.description,
            })),
            watchlistCount: watchlists.length,
            watchlists: watchlists.slice(0, 10).map((w) => ({
              id: w.id,
              name: w.name,
              symbolCount: w.items.length,
              sampleSymbols: w.items.slice(0, 8).map((it) => it.symbol),
            })),
            recentHistoryCount: history.length,
            recentHistory: history.slice(0, 5).map((h) => ({
              id: h.id,
              scanName: h.scanName,
              timeframe: h.timeframe,
              matchedCount: h.matchedCount,
              executedAt: h.executedAt,
            })),
            metricCatalogTotal: METRIC_CATALOG.length,
            metricsSample: metricsFiltered.slice(0, 20).map((m) => ({
              id: m.id,
              label: m.label,
              category: m.category,
              dataType: m.type,
            })),
          },
        };
      }

      case 'run_market_scanner': {
        const templateId =
          typeof args.templateId === 'string' && args.templateId.trim()
            ? args.templateId.trim()
            : undefined;
        const maxSymbolsRaw = Number(args.maxSymbols);
        const maxSymbols = Number.isFinite(maxSymbolsRaw)
          ? Math.max(1, Math.min(40, Math.round(maxSymbolsRaw)))
          : 20;
        const requestedSymbols = Array.isArray(args.symbols)
          ? args.symbols
              .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
              .map((s) => s.trim().toUpperCase())
              .slice(0, maxSymbols)
          : [];

        const scanDef: ScanDefinition =
          (templateId
            ? BUILTIN_SCAN_TEMPLATES.find((t) => t.id === templateId) ||
              loadScans().find((s) => s.id === templateId)
            : BUILTIN_SCAN_TEMPLATES[0]) ?? BUILTIN_SCAN_TEMPLATES[0];

        // Evaluate deterministically against available active chart bars only when no live multi-symbol
        // fetch adapter is connected in headless contexts; never fabricate multi-symbol prices.
        const activeSym = chart.symbol.toUpperCase();
        const unresolvedSymbols = requestedSymbols.filter((s) => s !== activeSym);
        const shouldEvalActive =
          bars.length >= 20 &&
          (requestedSymbols.length === 0 || requestedSymbols.includes(activeSym));

        if (!shouldEvalActive) {
          return {
            toolName,
            ok: true,
            summary: `Scan "${scanDef.name}" could not complete on ${unresolvedSymbols.length || 0} uncached symbol(s); only loaded chart bars are available in this local execution pass.`,
            data: {
              scanId: scanDef.id,
              scanName: scanDef.name,
              timeframe: scanDef.timeframe,
              maxSymbolsCap: maxSymbols,
              evaluatedCount: 0,
              matchedCount: 0,
              matches: [],
              unresolvedSymbols,
              incomplete: true,
              limitations: [
                bars.length < 20
                  ? `Active chart ${activeSym} has only ${bars.length} loaded bar(s); minimum 20 required for metric evaluation.`
                  : 'Remote multi-symbol OHLCV scanning requires the Scanner UI live feed; no external prices were fabricated.',
              ],
            },
          };
        }

        const isSynthetic =
          chart.marketType === 'synthetic' ||
          bars.every((b) => b.sourceLayer === 'synthetic' || b.volumeClass === 'SYNTHETIC_DEMO');
        const baseAsset = activeSym.replace(/USDT|USDC|USD$/i, '') || activeSym;
        const quoteAsset = activeSym.endsWith('USDT') ? 'USDT' : 'USD';
        const metrics = computeScannerMetrics({
          meta: {
            symbol: activeSym,
            pair: activeSym,
            name: activeSym,
            baseAsset,
            quoteAsset,
            marketType: (chart.marketType || 'spot') as MarketType,
            contractType: isSynthetic ? 'SYNTHETIC' : 'SPOT',
            exchange: isSynthetic ? 'synthetic' : 'binance',
            status: 'TRADING',
            pricePrecision: 2,
            quantityPrecision: 4,
            tickSize: 0.01,
          },
          timeframe: chart.tf,
          higherTimeframe: null,
          bars,
          htfBars: [],
          ticker: null,
          trades: [],
          orderBook: null,
          benchmarkBars: [],
          lookbackBars: Math.min(bars.length, 200),
          isLiveFeed: !isSynthetic,
          providerId: isSynthetic ? 'unknown' : 'binance-spot',
          provenance: isSynthetic ? 'synthetic-research' : 'exchange-observed',
        });
        const matched = evaluateFilterGroup(metrics, scanDef.filterGroup);

        return {
          toolName,
          ok: true,
          summary: `${isSynthetic ? '[DEMO/SAMPLE DATA] ' : ''}Evaluated "${scanDef.name}" on loaded ${activeSym} (${chart.tf}): ${matched ? 'MATCHED' : 'did not match'}${unresolvedSymbols.length ? ` (${unresolvedSymbols.length} symbol(s) unavailable locally)` : ''}.`,
          data: {
            scanId: scanDef.id,
            scanName: scanDef.name,
            timeframe: chart.tf,
            maxSymbolsCap: maxSymbols,
            isSyntheticData: isSynthetic,
            evaluatedCount: 1,
            matchedCount: matched ? 1 : 0,
            matches: matched
              ? [
                  {
                    symbol: activeSym,
                    price: metrics.price,
                    change24hPct: metrics.change24hPct,
                    rsi14: metrics.rsi14,
                    adx14: metrics.adx14,
                    relativeVolume: metrics.relativeVolume,
                    dataStatus: metrics.dataStatus,
                  },
                ]
              : [],
            evaluatedMetricsSummary: {
              symbol: activeSym,
              matched,
              price: metrics.price,
              change24hPct: metrics.change24hPct,
              rsi14: metrics.rsi14,
              atrPct: metrics.atrPct,
              adx14: metrics.adx14,
              relativeVolume: metrics.relativeVolume,
              dataStatus: metrics.dataStatus,
            },
            unresolvedSymbols,
            incomplete: unresolvedSymbols.length > 0,
            limitations: [
              ...(isSynthetic ? ['Active chart uses synthetic/demo data; not real market evidence.'] : []),
              ...(unresolvedSymbols.length > 0
                ? [`${unresolvedSymbols.length} requested symbol(s) were not loaded locally and were reported unresolved rather than fabricated.`]
                : []),
            ],
          },
        };
      }

      case 'discover_instruments': {
        const query =
          typeof args.query === 'string' && args.query.trim() ? args.query.trim() : undefined;
        const limitRaw = Number(args.limit);
        const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(40, Math.round(limitRaw))) : 20;
        const assetClass =
          typeof args.assetClass === 'string' && args.assetClass.trim()
            ? args.assetClass.trim().toLowerCase()
            : undefined;

        try {
          const catalog = await fetchMultiAssetCatalog({
            query,
            assetClass: assetClass as Parameters<typeof fetchMultiAssetCatalog>[0] extends { assetClass?: infer A } ? A : never,
            limit,
          });
          return {
            toolName,
            ok: true,
            summary: `Discovered ${catalog.length} instrument(s)${query ? ` matching "${query}"` : ''} from MEVO Market Data catalog.`,
            data: {
              count: catalog.length,
              offline: false,
              instruments: catalog.slice(0, limit).map((item) => ({
                canonicalId: item.canonicalId,
                symbol: item.symbol,
                name: item.name,
                assetClass: item.assetClass,
                exchange: item.exchangeLabel,
                currency: item.currency,
                supportedTimeframes: item.supportedTimeframes,
                freshnessLabel: item.freshnessLabel,
                isReferenceRateOnly: item.isReferenceRateOnly,
                storedBarCount: item.storedBarCount,
              })),
            },
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            toolName,
            ok: true,
            summary: `Instrument catalog lookup is unavailable/offline right now (${msg}). No instruments were fabricated.`,
            data: {
              count: 0,
              offline: true,
              error: msg,
              instruments: [],
            },
          };
        }
      }

      case 'query_journal': {
        const { trades, warning } = loadJournalTrades();
        const notes = loadJournalNotes();
        const symbolFilter =
          typeof args.symbol === 'string' && args.symbol.trim() ? args.symbol.trim() : '';
        const strategyFilter =
          typeof args.strategy === 'string' && args.strategy.trim() ? args.strategy.trim() : '';
        const includeHypothetical =
          typeof args.includeHypothetical === 'boolean' ? args.includeHypothetical : true;

        const filtered = filterAndSortJournalTrades(trades, {
          ...DEFAULT_JOURNAL_FILTER,
          symbol: symbolFilter,
          strategy: strategyFilter,
          classifications: includeHypothetical
            ? DEFAULT_JOURNAL_FILTER.classifications
            : ['actual_imported', 'manual_historical', 'research_observation'],
        });

        const actualTrades = filtered.filter(
          (t) => t.classification === 'actual_imported' || t.classification === 'manual_historical'
        );
        const replayTrades = filtered.filter((t) => t.classification === 'hypothetical_replay');
        const analyticsAll = computeJournalAnalytics(actualTrades.length > 0 ? actualTrades : filtered);
        const replayAnalytics = replayTrades.length > 0 ? computeJournalAnalytics(replayTrades) : null;

        return {
          toolName,
          ok: true,
          summary: `Journal: ${filtered.length} trade(s) (${actualTrades.length} actual/manual, ${replayTrades.length} hypothetical replay), ${notes.length} note(s).`,
          data: {
            storageAvailable: getSafeStorageAvailable(),
            ...(warning ? { storageWarning: warning } : {}),
            totalTrades: trades.length,
            matchedTrades: filtered.length,
            actualOrManualCount: actualTrades.length,
            hypotheticalReplayCount: replayTrades.length,
            noteCount: notes.length,
            analyticsScope:
              actualTrades.length > 0
                ? 'actual_and_manual_only (hypothetical_replay separated)'
                : 'filtered_records',
            analytics: {
              sampleSize: analyticsAll.sampleSize,
              closedCount: analyticsAll.closedCount,
              winRatePct: analyticsAll.winRatePct,
              profitFactor: analyticsAll.profitFactor,
              expectancy: analyticsAll.expectancy,
              avgRealizedR: analyticsAll.avgRealizedR,
              netRealizedPnl: analyticsAll.netRealizedPnl,
              maxDrawdown: analyticsAll.maxDrawdown,
            },
            ...(replayAnalytics
              ? {
                  hypotheticalReplayAnalytics: {
                    sampleSize: replayAnalytics.sampleSize,
                    closedCount: replayAnalytics.closedCount,
                    winRatePct: replayAnalytics.winRatePct,
                    netRealizedPnl: replayAnalytics.netRealizedPnl,
                  },
                }
              : {}),
            recentTrades: filtered.slice(0, 12).map((t) => ({
              id: t.id,
              symbol: t.symbol,
              direction: t.direction,
              status: t.status,
              classification: t.classification,
              entryPrice: t.entryPrice,
              realizedPnl: t.realizedPnl,
              realizedRMultiple: t.realizedRMultiple ?? null,
              strategyName: t.strategyName || null,
            })),
            recentNotes: notes.slice(0, 8).map((n) => ({
              id: n.id,
              title: n.title,
              targetType: n.targetType,
              targetRef: n.targetRef,
            })),
          },
        };
      }

      case 'query_calendar_funding': {
        const importanceFilter =
          typeof args.importance === 'string' && args.importance.trim()
            ? args.importance.trim().toLowerCase()
            : undefined;
        const currencyFilter =
          typeof args.currency === 'string' && args.currency.trim()
            ? args.currency.trim().toUpperCase()
            : undefined;
        const categoryFilter =
          typeof args.category === 'string' && args.category.trim()
            ? args.category.trim().toLowerCase()
            : undefined;

        const allEvents = calendarEngineManager.getAllEvents();
        const feedHealth = calendarEngineManager.getFeedHealth();
        const filters = loadCalendarFilters();
        const alerts = loadCalendarEventAlerts();
        const notes = loadEventNotes();

        const filtered = allEvents.filter((ev) => {
          if (importanceFilter && ev.impact.toLowerCase() !== importanceFilter) return false;
          if (currencyFilter && (ev.currency || '').toUpperCase() !== currencyFilter) return false;
          if (categoryFilter && (ev.category || '').toLowerCase() !== categoryFilter) return false;
          return true;
        });

        const fundingHealth = fundamentalDataProvider.getLiveFundingStatus();
        const activeRecord = fundamentalDataProvider.getRecord(chart.symbol);
        const fundingState = activeRecord
          ? describeFundingDisplayState(activeRecord, fundingHealth)
          : null;

        return {
          toolName,
          ok: true,
          summary: `Calendar feed=${feedHealth.status} (${filtered.length}/${allEvents.length} event(s)); live funding status=${fundingHealth.status}.`,
          data: {
            calendarFeedHealth: feedHealth,
            calendarLastUpdatedMs: calendarEngineManager.getLastUpdated(),
            calendarLastError: calendarEngineManager.getLastError(),
            calendarIsLoading: calendarEngineManager.getIsLoading(),
            savedFilters: filters,
            eventAlertCount: alerts.length,
            eventNoteCount: Object.keys(notes).length,
            totalEvents: allEvents.length,
            matchedEvents: filtered.length,
            events: filtered.slice(0, 15).map((e) => ({
              id: e.id,
              title: e.title,
              currency: e.currency,
              impact: e.impact,
              category: e.category,
              status: e.status,
              provenance: e.provenance,
              timestampMs: e.timestampMs,
              isoUtc: new Date(e.timestampMs).toISOString(),
              forecast: e.forecast ?? null,
              previous: e.previous ?? null,
              actual: e.actual ?? null,
            })),
            fundingHealth,
            ...(fundingState
              ? {
                  activeSymbolFunding: {
                    symbol: chart.symbol,
                    state: fundingState.state,
                    badgeText: fundingState.badgeText,
                    syncNotice: fundingState.syncNotice,
                    warningMessage: fundingState.warningMessage,
                  },
                }
              : {}),
          },
        };
      }

      case 'query_fundamentals': {
        const symbol =
          typeof args.symbol === 'string' && args.symbol.trim()
            ? args.symbol.trim().toUpperCase()
            : chart.symbol.toUpperCase();
        const record = fundamentalDataProvider.getRecord(symbol);
        const fxContext = fundamentalDataProvider.getFxPairContext(symbol);
        const allRecords = fundamentalDataProvider.getAllRecords();
        const notes = loadFundamentalNotes();
        const fundingHealth = fundamentalDataProvider.getLiveFundingStatus();

        if (!record && !fxContext) {
          return {
            toolName,
            ok: true,
            summary: `No fundamental snapshot record found for "${symbol}". Available baseline symbols: ${allRecords.map((r) => r.symbol).join(', ')}.`,
            data: {
              symbol,
              found: false,
              availableSymbols: allRecords.map((r) => ({
                symbol: r.symbol,
                assetClass: r.assetClass,
                provenance: r.provenance,
                observationDate: r.observationDate,
              })),
            },
          };
        }

        const derived: Record<string, unknown> = {};
        if (
          record?.forexMacro?.sovereignYield10yPct !== undefined &&
          record?.forexMacro?.sovereignYield2yPct !== undefined
        ) {
          derived.yieldSpreadBps = calculateYieldSpreadBps(
            record.forexMacro.sovereignYield10yPct,
            record.forexMacro.sovereignYield2yPct
          );
        }
        if (record?.forexMacro?.policyRatePct !== undefined && record?.forexMacro?.cpiYoYPct !== undefined) {
          derived.realPolicyRatePct = calculateRealPolicyRate(
            record.forexMacro.policyRatePct,
            record.forexMacro.cpiYoYPct
          );
        }
        if (record?.crypto) {
          derived.supplyOverhang = evaluateSupplyOverhang(record.crypto);
        }
        if (record?.equity) {
          derived.equityValuation = evaluateEquityValuation(record.equity);
        }

        const isBaselineSnapshot = record?.provenance === 'baseline_snapshot';
        const observationDate = record?.observationDate ?? null;
        const snapshotDateIsPast = isSnapshotDatePast(observationDate);

        return {
          toolName,
          ok: true,
          summary: `${isBaselineSnapshot ? `[BASELINE SNAPSHOT ${observationDate || '2024-12-20'} — NOT LIVE] ` : ''}Loaded fundamental context for ${symbol} (provenance=${record?.provenance ?? 'fx_pair_context'}).`,
          data: {
            symbol,
            found: true,
            provenance: record?.provenance ?? 'baseline_snapshot',
            isBaselineSnapshot,
            snapshotDate: observationDate,
            snapshotDateIsPast,
            freshnessDisclosure: isBaselineSnapshot
              ? `Historical baseline snapshot (${observationDate || '2024-12-20'}) — NOT live real-time macro/fundamental data.`
              : record?.provenance === 'synthetic'
                ? 'Synthetic simulation record — not real market fundamentals.'
                : `Provenance: ${record?.provenance ?? 'baseline_snapshot'}.`,
            fundingHealth,
            ...(record
              ? {
                  record: {
                    symbol: record.symbol,
                    assetClass: record.assetClass,
                    dataSource: record.dataSource,
                    observationDate: record.observationDate,
                    provenance: record.provenance,
                    crypto: record.crypto,
                    forexMacro: record.forexMacro,
                    equity: record.equity,
                    commodity: record.commodity,
                    synthetic: record.synthetic,
                    notes: record.notes,
                  },
                }
              : {}),
            ...(fxContext ? { fxContext } : {}),
            derivedMetrics: derived,
            userNote: notes[symbol] ?? null,
          },
        };
      }

      case 'inspect_orderflow_state': {
        const prov = detectBarVolumeProvenance(bars, chart);
        const vp = bars.length >= 5 && !prov.isSynthetic ? calcVolumeProfile(bars.slice(-120), 24, 0.7) : null;
        const tpo = bars.length >= 10 && !prov.isSynthetic ? calcTpoMarketProfile(bars.slice(-120), 24) : null;

        const cvdStatus = prov.hasVerifiedTakerVolume ? 'AVAILABLE_FROM_BARS' : 'UNAVAILABLE';
        const footprintStatus = prov.hasVerifiedTakerVolume
          ? 'BAR_DELTA_ONLY_NO_TICK_FOOTPRINT'
          : 'UNAVAILABLE';
        const domStatus = 'UNAVAILABLE'; // L2 DOM requires live browser WebSocket order book snapshots

        return {
          toolName,
          ok: true,
          summary: `Order-flow check on ${chart.symbol} (${prov.marketType}): overall=${prov.orderFlowStatus}, CVD=${cvdStatus}, Footprint=${footprintStatus}, L2_DOM=${domStatus}.`,
          data: {
            symbol: chart.symbol,
            timeframe: chart.tf,
            marketType: prov.marketType,
            isSyntheticData: prov.isSynthetic,
            orderFlowStatus: prov.orderFlowStatus,
            cvdStatus,
            takerDeltaStatus: prov.hasVerifiedTakerVolume ? 'AVAILABLE' : 'UNAVAILABLE',
            footprintStatus,
            liveDomStatus: domStatus,
            reason: prov.reason,
            ...(vp
              ? {
                  volumeProfile: {
                    poc: vp.poc,
                    vah: vp.vah,
                    val: vp.val,
                    sourceNote: prov.hasVerifiedTakerVolume
                      ? 'Computed from real bar buy/sell taker volume.'
                      : 'Directional coloring is range/close-weighted bar estimate only (not verified taker delta).',
                  },
                }
              : { volumeProfile: null }),
            ...(tpo
              ? {
                  tpoMarketProfile: {
                    tpoPoc: tpo.tpoPoc,
                    tpoVah: tpo.tpoVah,
                    tpoVal: tpo.tpoVal,
                    ibHigh: tpo.ibHigh,
                    ibLow: tpo.ibLow,
                    rangeExtension: tpo.rangeExtension,
                    amtState: tpo.amtState,
                    singlePrintCount: tpo.singlePrintCount,
                  },
                }
              : { tpoMarketProfile: null }),
          },
        };
      }

      case 'inspect_intelligence_hub': {
        const loaded = loadResearchPackages();
        const symbolFilter =
          typeof args.symbol === 'string' && args.symbol.trim()
            ? args.symbol.trim().toUpperCase()
            : undefined;
        const filtered = symbolFilter
          ? loaded.packages.filter((p) => (p.symbol || '').toUpperCase().includes(symbolFilter))
          : loaded.packages;

        return {
          toolName,
          ok: true,
          summary: `Intelligence Hub: ${filtered.length} saved research package(s) (${loaded.packages.length} total)${loaded.droppedCount > 0 ? `, ${loaded.droppedCount} dropped on validation` : ''}.`,
          data: {
            storageAvailable: getSafeStorageAvailable(),
            ...(loaded.warning ? { storageWarning: loaded.warning } : {}),
            droppedCount: loaded.droppedCount,
            totalPackages: loaded.packages.length,
            matchedCount: filtered.length,
            packages: filtered.slice(0, 12).map((p) => ({
              id: p.id,
              title: p.title,
              symbol: p.symbol,
              timeframes: p.timeframes,
              status: p.status,
              evidenceCount: p.evidenceIds.length,
              evidenceSnapshotCount: p.evidenceSnapshotCount,
              reproducibilityStatus: p.reproducibilityStatus,
              limitations: p.limitations ?? [],
              updatedAt: p.updatedAt,
            })),
          },
        };
      }

      case 'inspect_workspace_settings': {
        const wsRepo = new LocalStorageWorkspaceRepository();
        const settingsRepo = new LocalStorageSettingsRepository();
        const wsRes = wsRepo.loadState();
        const settingsRes = settingsRepo.load();
        const templates = loadChartTemplates();
        const docking = loadDockingStates();

        return {
          toolName,
          ok: true,
          summary: `Workspace state: ${wsRes.data?.workspaces.length ?? 0} workspace(s), ${templates.length} template(s), ${Object.keys(DOCKABLE_MODULE_META).length} dockable module(s).`,
          data: {
            storageAvailable: getSafeStorageAvailable(),
            workspaceCount: wsRes.data?.workspaces.length ?? 0,
            activeWorkspaceId: wsRes.data?.activeWorkspaceId ?? null,
            workspaces: (wsRes.data?.workspaces ?? []).slice(0, 15).map((w) => ({
              id: w.id,
              name: w.name,
              chartCount: w.charts.length,
              layout: w.layout,
            })),
            templateCount: templates.length,
            templates: templates.slice(0, 15).map((t) => ({
              id: t.id,
              name: t.name,
              builtIn: Boolean((t as { builtIn?: boolean }).builtIn),
              indicatorCount: t.indicators.length,
              chartType: t.chartType,
            })),
            settingsTheme: settingsRes.data?.interface?.uiTheme ?? null,
            settingsSummary: settingsRes.data
              ? {
                  general: settingsRes.data.general,
                  interface: settingsRes.data.interface,
                  behaviour: settingsRes.data.behaviour,
                }
              : null,
            dockingStates: docking,
            dockableModules: Object.entries(DOCKABLE_MODULE_META).map(([id, meta]) => ({
              id,
              label: meta.label,
              location: docking[id as DockableModuleId] ?? 'docked',
            })),
          },
        };
      }

      default:
        return {
          toolName,
          ok: false,
          summary: `Unsupported terminal tool "${toolName}".`,
          data: { error: `Unknown read-only terminal tool "${toolName}".` },
        };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      toolName,
      ok: false,
      summary: `Terminal tool "${toolName}" failed: ${msg}`,
      data: { error: msg },
    };
  }
}

export interface ManageAlertActionInput {
  operation: 'create' | 'pause' | 'resume' | 'delete';
  alertId?: string;
  name?: string;
  symbol?: string;
  marketType?: MarketType;
  timeframe?: Timeframe;
  conditionId?: string;
  price?: number;
  note?: string;
}

export function executeManageAlertAction(
  action: ManageAlertActionInput,
  fallbackChart: { symbol: string; tf: Timeframe; marketType?: MarketType }
): { ok: boolean; message: string; alert?: InstitutionalAlert } {
  const storage = new LocalAlertStorageAdapter();
  const loaded = storage.loadAll();

  if (action.operation === 'create') {
    const symbol = (action.symbol || fallbackChart.symbol).trim().toUpperCase();
    const timeframe = action.timeframe || fallbackChart.tf;
    const marketType = action.marketType || fallbackChart.marketType || 'spot';
    let draft: InstitutionalAlert;
    const condId = action.conditionId?.trim() as AlertConditionId | undefined;
    if (condId && ALERT_CONDITION_CATALOG.some((c) => c.id === condId)) {
      const leaf = createConditionLeaf(condId, timeframe, {
        ...(action.price !== undefined ? { threshold: action.price } : {}),
        evalTiming: 'closed_bar',
      });
      const now = Date.now();
      draft = {
        ...createQuickPriceAlert({
          symbol,
          marketType,
          timeframe,
          price: action.price ?? 0,
          name: action.name,
          note: action.note,
          sourceOrigin: 'ai_draft',
        }),
        id: `alt_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        rootGroup: createConditionGroup('AND', [leaf]),
      };
    } else if (typeof action.price === 'number' && Number.isFinite(action.price) && action.price > 0) {
      draft = createQuickPriceAlert({
        symbol,
        marketType,
        timeframe,
        price: action.price,
        name: action.name,
        note: action.note,
        sourceOrigin: 'ai_draft',
      });
    } else {
      return {
        ok: false,
        message: 'Creating an alert requires either a valid conditionId or a positive numeric price.',
      };
    }

    const validation = validateAlertDefinition(draft);
    if (!validation.valid) {
      return {
        ok: false,
        message: `Alert validation failed: ${validation.errors.join(' ')}`,
      };
    }

    const next = [draft, ...loaded.alerts];
    const write = storage.saveAlerts(next);
    if (!write.ok) {
      return { ok: false, message: write.error || 'Failed to save alert to localStorage.' };
    }
    return { ok: true, message: `Created alert "${draft.name}" (${draft.id}).`, alert: draft };
  }

  if (!action.alertId) {
    return { ok: false, message: `Alert operation "${action.operation}" requires an alertId.` };
  }
  const target = loaded.alerts.find((a) => a.id === action.alertId);
  if (!target) {
    return { ok: false, message: `Alert "${action.alertId}" was not found.` };
  }

  if (action.operation === 'delete') {
    const next = loaded.alerts.filter((a) => a.id !== action.alertId);
    const write = storage.saveAlerts(next);
    if (!write.ok) return { ok: false, message: write.error || 'Failed to delete alert.' };
    return { ok: true, message: `Deleted alert "${target.name}".` };
  }

  const nextStatus: AlertStatus = action.operation === 'pause' ? 'paused' : 'active';
  const next = loaded.alerts.map((a) =>
    a.id === action.alertId ? { ...a, status: nextStatus, updatedAtMs: Date.now() } : a
  );
  const write = storage.saveAlerts(next);
  if (!write.ok) return { ok: false, message: write.error || 'Failed to update alert status.' };
  return {
    ok: true,
    message: `${action.operation === 'pause' ? 'Paused' : 'Resumed'} alert "${target.name}".`,
    alert: next.find((a) => a.id === action.alertId),
  };
}

export interface LogJournalEntryActionInput {
  operation: 'create_trade' | 'create_note';
  symbol?: string;
  direction?: TradeDirection;
  entryPrice?: number;
  positionSize?: number;
  classification?: TradeClassification;
  strategyName?: string;
  title?: string;
  body?: string;
  tags?: string[];
}

export function executeLogJournalEntryAction(
  action: LogJournalEntryActionInput,
  fallbackChart: { symbol: string; tf: Timeframe; marketType?: MarketType }
): { ok: boolean; message: string; recordId?: string } {
  const nowIso = new Date().toISOString();
  if (action.operation === 'create_note') {
    const title = action.title?.trim();
    const body = action.body?.trim();
    if (!title || !body) {
      return { ok: false, message: 'Creating a journal note requires both title and body.' };
    }
    const existing = loadJournalNotes();
    const note: JournalStandaloneNote = {
      id: generateJournalId('note'),
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      targetType: action.symbol ? 'symbol' : 'general',
      targetRef: (action.symbol || fallbackChart.symbol).toUpperCase(),
      title: title.slice(0, 120),
      body: body.slice(0, 4000),
      category: 'research',
      tags: Array.isArray(action.tags) ? action.tags.slice(0, 10) : [],
      isAiDraft: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const write = saveJournalNotes([note, ...existing]);
    if (!write.ok) return { ok: false, message: write.error || 'Failed to save journal note.' };
    return { ok: true, message: `Saved journal note "${note.title}" (${note.id}).`, recordId: note.id };
  }

  // Never fabricate execution prices or sizes; require explicit user-supplied values
  if (
    typeof action.entryPrice !== 'number' ||
    !Number.isFinite(action.entryPrice) ||
    action.entryPrice <= 0 ||
    typeof action.positionSize !== 'number' ||
    !Number.isFinite(action.positionSize) ||
    action.positionSize <= 0
  ) {
    return {
      ok: false,
      message: 'Logging a journal trade requires explicit positive entryPrice and positionSize.',
    };
  }

  const symbol = (action.symbol || fallbackChart.symbol).trim().toUpperCase();
  const dir: TradeDirection = action.direction === 'short' ? 'short' : 'long';
  const draft: JournalTradeRecord = recalculateTradeMetrics({
    id: generateJournalId('trd'),
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    classification: action.classification || 'manual_historical',
    status: 'open',
    outcome: 'open',
    symbol,
    exchange: 'manual',
    marketType: fallbackChart.marketType || 'spot',
    timeframe: fallbackChart.tf,
    direction: dir,
    entryTimestampMs: Date.now(),
    entryPrice: action.entryPrice,
    positionSize: action.positionSize,
    remainingSize: action.positionSize,
    fees: 0,
    fundingCost: 0,
    grossPnl: 0,
    realizedPnl: 0,
    strategyName: action.strategyName || '',
    setupCategory: '',
    marketRegime: '',
    tags: Array.isArray(action.tags) ? action.tags.slice(0, 10) : ['ai-confirmed'],
    fills: [],
    annotations: {
      preTradeThesis: action.body || '',
      entryReasoning: '',
      riskAssessment: '',
      exitReasoning: '',
      postTradeReview: '',
      lessonsLearned: '',
      mistakesAndRuleViolations: '',
    },
    revisionHistory: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  if (!validateJournalTrade(draft)) {
    return { ok: false, message: 'Journal trade failed schema validation.' };
  }

  const loaded = loadJournalTrades();
  const write = saveJournalTrades([draft, ...loaded.trades]);
  if (!write.ok) return { ok: false, message: write.error || 'Failed to save journal trade.' };
  return {
    ok: true,
    message: `Logged ${draft.direction} ${draft.symbol} journal entry (${draft.id}).`,
    recordId: draft.id,
  };
}

export interface ManageWorkspaceSettingsActionInput {
  operation: 'set_dock_location' | 'switch_workspace' | 'apply_template';
  dockModule?: DockableModuleId;
  dockLocation?: DockLocation;
  workspaceId?: string;
  templateId?: string;
}

export function executeManageWorkspaceSettingsAction(
  action: ManageWorkspaceSettingsActionInput
): { ok: boolean; message: string } {
  if (action.operation === 'set_dock_location') {
    if (!action.dockModule || !(action.dockModule in DOCKABLE_MODULE_META)) {
      return { ok: false, message: `Unknown dockable module "${String(action.dockModule ?? '')}".` };
    }
    const loc = action.dockLocation;
    if (loc !== 'docked' && loc !== 'floating' && loc !== 'popout') {
      return { ok: false, message: 'dockLocation must be "docked", "floating", or "popout".' };
    }
    const current = loadDockingStates();
    saveDockingStates({ ...current, [action.dockModule]: loc });
    return {
      ok: true,
      message: `Set ${DOCKABLE_MODULE_META[action.dockModule].label} dock mode to "${loc}".`,
    };
  }

  if (action.operation === 'switch_workspace') {
    if (!action.workspaceId) {
      return { ok: false, message: 'switch_workspace requires a workspaceId.' };
    }
    const repo = new LocalStorageWorkspaceRepository();
    const state = repo.loadState();
    const exists = state.data?.workspaces.some((w) => w.id === action.workspaceId);
    if (!state.ok || !state.data || !exists) {
      return { ok: false, message: `Workspace "${action.workspaceId}" was not found.` };
    }
    const saved = repo.saveState({ ...state.data, activeWorkspaceId: action.workspaceId });
    if (!saved.ok) return { ok: false, message: saved.error || 'Failed to switch workspace.' };
    return { ok: true, message: `Switched active workspace to "${action.workspaceId}".` };
  }

  if (action.operation === 'apply_template') {
    if (!action.templateId) {
      return { ok: false, message: 'apply_template requires a templateId.' };
    }
    const tpl = loadChartTemplates().find((t) => t.id === action.templateId);
    if (!tpl) {
      return { ok: false, message: `Chart template "${action.templateId}" was not found.` };
    }
    return {
      ok: true,
      message: `Validated chart template "${tpl.name}" (${tpl.id}) for application.`,
    };
  }

  return { ok: false, message: `Unsupported workspace operation "${String(action.operation)}".` };
}
