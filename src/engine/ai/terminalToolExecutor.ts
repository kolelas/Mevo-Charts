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
import type { ReplayInspectionSnapshot } from '../replay/types.ts';
import {
  ALERT_CONDITION_CATALOG,
  ALERT_CONDITION_MAP,
  collectConditionLeafList,
  createConditionGroup,
  createConditionLeaf,
  createQuickPriceAlert,
} from '../alerts/catalog.ts';
import { AlertEngineManager } from '../alerts/manager.ts';
import { LocalAlertStorageAdapter } from '../alerts/storage.ts';
import type {
  AlertConditionId,
  AlertConditionLeaf,
  AlertConditionNode,
  AlertStatus,
  InstitutionalAlert,
} from '../alerts/types.ts';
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
  type DockLocation,
  type DockableModuleId,
  loadDockingStates,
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
  type JournalFilterState,
  type JournalStandaloneNote,
  type JournalTradeRecord,
  type TradeClassification,
  type TradeDirection,
  type TradeLifecycleStatus,
} from '../journal/types.ts';
import type { MarketDataAdapter } from '../marketData.ts';
import { fetchMultiAssetCatalog } from '../multiAssetAdapter.ts';
import { computeOrderFlowAnalytics } from '../orderflow/cvdAndSignals.ts';
import { aggregateFootprintBars } from '../orderflow/footprint.ts';
import { filterAndEnrichTape } from '../orderflow/tape.ts';
import { METRIC_CATALOG } from '../scanner/filters.ts';
import {
  type MarketScannerEngine,
  marketScannerEngine,
} from '../scanner/scannerEngine.ts';
import {
  loadScanHistory,
  loadScans,
  loadWatchlists,
} from '../scanner/storage.ts';
import {
  BUILTIN_RANKING_PROFILES,
  BUILTIN_SCAN_TEMPLATES,
} from '../scanner/templates.ts';
import type { ScanDefinition, WatchlistRecord } from '../scanner/types.ts';
import {
  LocalStorageSettingsRepository,
  LocalStorageWorkspaceRepository,
} from '../storage.ts';
import { loadChartTemplates } from '../templates.ts';
import { TF_MS } from '../timeframes.ts';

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
  'inspect_replay_state',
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

const VALID_JOURNAL_CLASSIFICATIONS = new Set<TradeClassification>([
  'actual_imported',
  'manual_historical',
  'hypothetical_replay',
  'research_observation',
]);
const VALID_JOURNAL_STATUSES = new Set<TradeLifecycleStatus>([
  'planned',
  'open',
  'partially_closed',
  'closed',
  'cancelled',
]);
const VALID_JOURNAL_DIRECTIONS = new Set<string>(['ALL', 'long', 'short']);
const VALID_JOURNAL_OUTCOMES = new Set<string>(['ALL', 'win', 'loss', 'break_even', 'open', 'cancelled']);
const VALID_TIMEFRAMES_SET = new Set<string>(Object.keys(TF_MS));

/**
 * Executes any of the 10 read-only full-terminal tools against real MEVO modules.
 */
export async function executeTerminalReadOnlyToolCall(params: {
  toolName: string;
  args: Record<string, unknown>;
  chart: ChartConfig;
  bars: Bar[];
  adapter?: MarketDataAdapter;
  scannerEngine?: MarketScannerEngine;
  alertManager?: AlertEngineManager | null;
  watchlists?: WatchlistRecord[];
  favorites?: string[];
  replaySnapshot?: ReplayInspectionSnapshot | null;
  signal?: AbortSignal;
}): Promise<TerminalToolExecutionResult> {
  const { toolName, args, chart, bars } = params;

  try {
    switch (toolName) {
      case 'inspect_alerts': {
        const snap = params.alertManager
          ? params.alertManager.getSnapshot()
          : (() => {
              const storage = new LocalAlertStorageAdapter();
              const loaded = storage.loadAll();
              return {
                alerts: loaded.alerts,
                history: loaded.history,
                notifications: loaded.notifications,
                unreadCount: loaded.notifications.filter((n) => !n.read && !n.dismissed).length,
                lastStorageError: loaded.warning ?? null,
              };
            })();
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

        const filteredAlerts = snap.alerts.filter((a) => {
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
          summary: `Alerts (${params.alertManager ? 'live manager' : 'storage'}): ${filteredAlerts.length} matching rule(s) (${snap.alerts.length} total), ${snap.history.length} trigger event(s), ${ALERT_CONDITION_CATALOG.length} supported condition types across ${Object.keys(categoryCounts).join('/')}.`,
          data: {
            source: params.alertManager ? 'live_alert_engine_manager' : 'local_storage_adapter',
            storageAvailable: getSafeStorageAvailable(),
            ...(snap.lastStorageError ? { storageWarning: snap.lastStorageError } : {}),
            totalAlerts: snap.alerts.length,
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
              conditionLeaves: collectConditionLeafList(a.rootGroup).map((l) => ({
                id: l.id,
                conditionId: l.conditionId,
                timeframe: l.timeframe,
                threshold: l.threshold,
                period: l.period,
                fastPeriod: l.fastPeriod,
                slowPeriod: l.slowPeriod,
                lookback: l.lookback,
                multiplier: l.multiplier,
              })),
              updatedAtIso: new Date(a.updatedAtMs).toISOString(),
            })),
            recentHistoryCount: snap.history.length,
            recentHistory: snap.history.slice(0, 10).map((h) => ({
              id: h.id,
              alertId: h.alertId,
              alertName: h.alertName,
              symbol: h.symbol,
              timeframe: h.timeframe,
              triggeredAtIso: new Date(h.triggeredAtMs).toISOString(),
            })),
            unreadNotifications: snap.unreadCount,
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
            deliveryDisclosure:
              'Alert evaluation runs locally in the browser while MEVO is open; remote email/Telegram/webhook delivery is not active without external backend configuration.',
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
        const watchlistIdArg =
          typeof args.watchlistId === 'string' && args.watchlistId.trim()
            ? args.watchlistId.trim()
            : undefined;
        const tfOverride =
          typeof args.timeframe === 'string' && VALID_TIMEFRAMES_SET.has(args.timeframe.trim().toLowerCase())
            ? (args.timeframe.trim().toLowerCase() as Timeframe)
            : undefined;
        const maxSymbolsRaw = Number(args.maxSymbols);
        const maxSymbols = Number.isFinite(maxSymbolsRaw)
          ? Math.max(1, Math.min(40, Math.round(maxSymbolsRaw)))
          : 20;
        const rawRequestedSymbols = Array.isArray(args.symbols)
          ? args.symbols
              .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
              .map((s) => s.trim().toUpperCase())
          : [];
        const uniqueRequestedSymbols = Array.from(new Set(rawRequestedSymbols));
        const cappedRequestedSymbols = uniqueRequestedSymbols.slice(0, maxSymbols);
        const cappedOutCount = Math.max(0, uniqueRequestedSymbols.length - cappedRequestedSymbols.length);

        const baseScan: ScanDefinition =
          (templateId
            ? BUILTIN_SCAN_TEMPLATES.find((t) => t.id === templateId) ||
              loadScans().find((s) => s.id === templateId)
            : BUILTIN_SCAN_TEMPLATES[0]) ?? BUILTIN_SCAN_TEMPLATES[0];

        const watchlists = params.watchlists ?? loadWatchlists();
        const favorites = params.favorites ?? [];
        const activeMarket = (chart.marketType || 'spot') as MarketType;

        if (!params.adapter) {
          return {
            toolName,
            ok: false,
            summary: `Multi-symbol scan "${baseScan.name}" could not run because no live MarketDataAdapter is connected in this execution context.`,
            data: {
              scanId: baseScan.id,
              scanName: baseScan.name,
              timeframe: tfOverride || baseScan.timeframe,
              maxSymbolsCap: maxSymbols,
              evaluatedCount: 0,
              matchedCount: 0,
              matches: [],
              unresolvedSymbols: cappedRequestedSymbols,
              incomplete: true,
              limitations: [
                'Full multi-symbol MarketScannerEngine.runScan() requires a connected MarketDataAdapter; no prices or scan rows were fabricated.',
              ],
            },
          };
        }

        const engine = params.scannerEngine ?? marketScannerEngine;
        if (engine.isRunning()) {
          return {
            toolName,
            ok: false,
            summary: 'Another market scan is already running. Wait for it to finish or cancel it before starting a new scan.',
            data: {
              scanId: baseScan.id,
              scanName: baseScan.name,
              concurrentConflict: true,
              running: true,
              matches: [],
            },
          };
        }

        if (params.signal?.aborted) {
          return {
            toolName,
            ok: false,
            summary: `Scan "${baseScan.name}" was cancelled before starting.`,
            data: {
              scanId: baseScan.id,
              scanName: baseScan.name,
              cancelled: true,
              matches: [],
            },
          };
        }

        const effectiveScan: ScanDefinition = {
          ...baseScan,
          timeframe: tfOverride || baseScan.timeframe,
          maxSymbols,
          loadHistoricalBars: true,
          ...(cappedRequestedSymbols.length > 0
            ? {
                universeMode: 'custom_symbols',
                customSymbols: cappedRequestedSymbols,
                marketTypes:
                  activeMarket === 'usdm' || activeMarket === 'coinm' || activeMarket === 'spot'
                    ? [activeMarket]
                    : ['spot'],
              }
            : watchlistIdArg
              ? {
                  universeMode: 'watchlist',
                  watchlistId: watchlistIdArg,
                }
              : {}),
        };

        const rankingProfile = BUILTIN_RANKING_PROFILES.find(
          (p) => p.id === effectiveScan.rankingProfileId
        );

        const onAbort = () => {
          engine.cancel();
        };
        params.signal?.addEventListener('abort', onAbort, { once: true });

        try {
          const result = await engine.runScan({
            adapter: params.adapter,
            scan: effectiveScan,
            activeMarket:
              activeMarket === 'usdm' || activeMarket === 'coinm' || activeMarket === 'spot'
                ? activeMarket
                : 'spot',
            rankingProfile,
            watchlists,
            favorites,
          });

          const resolvedRows = result.rows.filter((r) => !r.isUnresolved);
          const matchedRows = resolvedRows.filter((r) => r.matchedFilters);
          const boundedRows = (matchedRows.length > 0 ? matchedRows : resolvedRows).slice(0, 20);
          const syntheticCount = resolvedRows.filter(
            (r) => r.metrics.provenance === 'synthetic-research'
          ).length;

          return {
            toolName,
            ok: !result.status.cancelled,
            summary: result.status.cancelled
              ? `Scan "${effectiveScan.name}" cancelled after ${result.scannedCount} resolved symbol(s).`
              : `Scanned ${result.scannedCount} resolved symbol(s) using "${effectiveScan.name}" (${effectiveScan.timeframe}, cap=${maxSymbols}): ${matchedRows.length} matched, ${result.unresolvedSymbols.length} unresolved.${syntheticCount > 0 ? ` [${syntheticCount} synthetic/demo row(s) — NOT real-market evidence]` : ''}`,
            data: {
              engine: 'MarketScannerEngine.runScan',
              scanId: effectiveScan.id,
              scanName: effectiveScan.name,
              timeframe: effectiveScan.timeframe,
              universeMode: effectiveScan.universeMode,
              universeLabel: result.universeLabel,
              maxSymbolsCap: maxSymbols,
              cappedOutRequestedSymbols: cappedOutCount,
              totalCatalogCount: result.totalCatalogCount,
              eligibleCount: result.eligibleCount,
              scannedCount: result.scannedCount,
              matchedCount: matchedRows.length,
              excludedCount: result.excludedCount,
              excludedReasons: result.excludedReasons,
              coveragePct: Number(result.coveragePct.toFixed(1)),
              cancelled: result.status.cancelled,
              errorCount: result.status.errorCount,
              incomplete:
                result.status.cancelled ||
                result.unresolvedSymbols.length > 0 ||
                result.status.errorCount > 0 ||
                cappedOutCount > 0,
              rows: boundedRows.map((r) => ({
                key: r.key,
                symbol: r.metrics.symbol,
                marketType: r.metrics.marketType,
                matchedFilters: r.matchedFilters,
                matchedFilterReasons: r.matchedFilterReasons,
                overallScore: Number(r.score.overallScore.toFixed(2)),
                regime: r.regimeAssessment.regime,
                price: r.metrics.price,
                change24hPct: r.metrics.change24hPct,
                rsi14: r.metrics.rsi14,
                adx14: r.metrics.adx14,
                relativeVolume: r.metrics.relativeVolume,
                providerId: r.metrics.providerId,
                provenance: r.metrics.provenance,
                dataStatus: r.metrics.dataStatus,
                ...(r.error ? { error: r.error } : {}),
              })),
              unresolvedSymbols: result.unresolvedSymbols.slice(0, 40),
              limitations: [
                ...(cappedOutCount > 0
                  ? [`${cappedOutCount} requested symbol(s) exceeded the 40-symbol AI scan cap (maxSymbols=${maxSymbols}).`]
                  : []),
                ...(result.unresolvedSymbols.length > 0
                  ? [`${result.unresolvedSymbols.length} symbol(s) could not be resolved by the provider catalog and were excluded from matches.`]
                  : []),
                ...(syntheticCount > 0
                  ? [`${syntheticCount} row(s) came from synthetic/demo data and cannot be treated as real market evidence.`]
                  : []),
                ...(result.status.errorCount > 0
                  ? [`${result.status.errorCount} symbol(s) returned incomplete or errored bar fetches.`]
                  : []),
              ],
            },
          };
        } finally {
          params.signal?.removeEventListener('abort', onAbort);
        }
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
        const allNotes = loadJournalNotes();

        const strOpt = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
        const searchFilter = strOpt(args.search);
        const symbolFilter = strOpt(args.symbol);
        const strategyFilter = strOpt(args.strategy);
        const setupFilter = strOpt(args.setup);
        const regimeFilter = strOpt(args.regime);
        const tagFilter = strOpt(args.tag);
        const noteCategoryFilter = strOpt(args.noteCategory).toLowerCase();
        const dateFrom = strOpt(args.dateFrom) || undefined;
        const dateTo = strOpt(args.dateTo) || undefined;
        const maxResultsRaw = Number(args.maxResults);
        const maxResults = Number.isFinite(maxResultsRaw)
          ? Math.max(1, Math.min(50, Math.round(maxResultsRaw)))
          : 20;

        // Validate enumerated filters strictly
        const rawDir = strOpt(args.direction) || 'ALL';
        const dirNorm = rawDir.toUpperCase() === 'ALL' ? 'ALL' : rawDir.toLowerCase();
        if (!VALID_JOURNAL_DIRECTIONS.has(dirNorm)) {
          return {
            toolName,
            ok: false,
            summary: `Invalid journal direction filter "${rawDir}".`,
            data: { error: `direction must be one of ALL, long, short.` },
          };
        }

        const rawOutcome = strOpt(args.outcome) || 'ALL';
        const outcomeNorm = rawOutcome.toUpperCase() === 'ALL' ? 'ALL' : rawOutcome.toLowerCase();
        if (!VALID_JOURNAL_OUTCOMES.has(outcomeNorm)) {
          return {
            toolName,
            ok: false,
            summary: `Invalid journal outcome filter "${rawOutcome}".`,
            data: { error: `outcome must be one of ALL, win, loss, break_even, open, cancelled.` },
          };
        }

        const rawTf = strOpt(args.timeframe) || 'ALL';
        const tfNorm = rawTf.toUpperCase() === 'ALL' ? 'ALL' : rawTf.toLowerCase();
        if (tfNorm !== 'ALL' && !VALID_TIMEFRAMES_SET.has(tfNorm)) {
          return {
            toolName,
            ok: false,
            summary: `Invalid journal timeframe filter "${rawTf}".`,
            data: { error: `Unsupported timeframe "${rawTf}".` },
          };
        }

        let classifications: TradeClassification[] = DEFAULT_JOURNAL_FILTER.classifications;
        if (Array.isArray(args.classifications) && args.classifications.length > 0) {
          const invalid = args.classifications.filter(
            (c) => typeof c !== 'string' || !VALID_JOURNAL_CLASSIFICATIONS.has(c as TradeClassification)
          );
          if (invalid.length > 0) {
            return {
              toolName,
              ok: false,
              summary: `Invalid journal classification filter value(s): ${invalid.join(', ')}.`,
              data: { error: 'Invalid classifications enum value.' },
            };
          }
          classifications = args.classifications as TradeClassification[];
        } else if (args.includeHypothetical === false) {
          classifications = ['actual_imported', 'manual_historical', 'research_observation'];
        }

        let statuses: TradeLifecycleStatus[] = DEFAULT_JOURNAL_FILTER.statuses;
        if (Array.isArray(args.statuses) && args.statuses.length > 0) {
          const invalid = args.statuses.filter(
            (s) => typeof s !== 'string' || !VALID_JOURNAL_STATUSES.has(s as TradeLifecycleStatus)
          );
          if (invalid.length > 0) {
            return {
              toolName,
              ok: false,
              summary: `Invalid journal status filter value(s): ${invalid.join(', ')}.`,
              data: { error: 'Invalid statuses enum value.' },
            };
          }
          statuses = args.statuses as TradeLifecycleStatus[];
        }

        if (dateFrom && Number.isNaN(Date.parse(dateFrom))) {
          return {
            toolName,
            ok: false,
            summary: `Invalid dateFrom "${dateFrom}".`,
            data: { error: 'dateFrom must be a valid ISO date string.' },
          };
        }
        if (dateTo && Number.isNaN(Date.parse(dateTo))) {
          return {
            toolName,
            ok: false,
            summary: `Invalid dateTo "${dateTo}".`,
            data: { error: 'dateTo must be a valid ISO date string.' },
          };
        }

        const appliedFilter: JournalFilterState = {
          ...DEFAULT_JOURNAL_FILTER,
          search: searchFilter,
          symbol: symbolFilter,
          strategy: strategyFilter,
          setup: setupFilter,
          regime: regimeFilter,
          direction: dirNorm as JournalFilterState['direction'],
          outcome: outcomeNorm as JournalFilterState['outcome'],
          timeframe: tfNorm as JournalFilterState['timeframe'],
          tag: tagFilter,
          classifications,
          statuses,
          dateFrom,
          dateTo,
        };

        const filtered = filterAndSortJournalTrades(trades, appliedFilter);

        // Strict attribution separation: compute analytics strictly within the filtered dataset
        const actualTrades = filtered.filter(
          (t) => t.classification === 'actual_imported' || t.classification === 'manual_historical'
        );
        const replayTrades = filtered.filter((t) => t.classification === 'hypothetical_replay');
        const researchObsTrades = filtered.filter((t) => t.classification === 'research_observation');

        const actualAnalytics = actualTrades.length > 0 ? computeJournalAnalytics(actualTrades) : null;
        const replayAnalytics = replayTrades.length > 0 ? computeJournalAnalytics(replayTrades) : null;

        // Filter standalone notes by symbol/targetRef, category, search, and tag
        const symUpper = symbolFilter.toUpperCase();
        const searchLower = searchFilter.toLowerCase();
        const tagLower = tagFilter.toLowerCase();
        const filteredNotes = allNotes.filter((n) => {
          if (symUpper && !(n.targetRef || '').toUpperCase().includes(symUpper)) return false;
          if (noteCategoryFilter && !(n.category || '').toLowerCase().includes(noteCategoryFilter)) return false;
          if (tagLower && !n.tags.some((tg) => tg.toLowerCase().includes(tagLower))) return false;
          if (searchLower) {
            const hay = `${n.title} ${n.body} ${n.targetRef} ${n.category} ${n.tags.join(' ')}`.toLowerCase();
            if (!hay.includes(searchLower)) return false;
          }
          return true;
        });

        const serializeAnalytics = (rep: ReturnType<typeof computeJournalAnalytics>) => ({
          sampleSize: rep.sampleSize,
          closedCount: rep.closedCount,
          winRatePct: rep.winRatePct,
          profitFactor: rep.profitFactor,
          expectancy: rep.expectancy,
          avgRealizedR: rep.avgRealizedR,
          netRealizedPnl: rep.netRealizedPnl,
          maxDrawdown: rep.maxDrawdown,
        });

        return {
          toolName,
          ok: true,
          summary: `Journal: ${filtered.length}/${trades.length} trade(s) matched (${actualTrades.length} actual/manual, ${replayTrades.length} hypothetical replay, ${researchObsTrades.length} research obs), ${filteredNotes.length}/${allNotes.length} note(s) matched.`,
          data: {
            storageAvailable: getSafeStorageAvailable(),
            ...(warning ? { storageWarning: warning } : {}),
            appliedFilters: {
              search: searchFilter || null,
              symbol: symbolFilter || null,
              strategy: strategyFilter || null,
              setup: setupFilter || null,
              regime: regimeFilter || null,
              direction: appliedFilter.direction,
              outcome: appliedFilter.outcome,
              timeframe: appliedFilter.timeframe,
              tag: tagFilter || null,
              classifications: appliedFilter.classifications,
              statuses: appliedFilter.statuses,
              dateFrom: dateFrom ?? null,
              dateTo: dateTo ?? null,
              noteCategory: noteCategoryFilter || null,
              maxResults,
            },
            totalTrades: trades.length,
            matchedTrades: filtered.length,
            actualOrManualCount: actualTrades.length,
            hypotheticalReplayCount: replayTrades.length,
            researchObservationCount: researchObsTrades.length,
            totalNotes: allNotes.length,
            matchedNotes: filteredNotes.length,
            analyticsScope:
              actualAnalytics && replayAnalytics
                ? 'separated_actual_vs_hypothetical_replay'
                : actualAnalytics
                  ? 'actual_and_manual_only'
                  : replayAnalytics
                    ? 'hypothetical_replay_only'
                    : 'no_closed_actual_or_replay_records',
            analytics: actualAnalytics ? serializeAnalytics(actualAnalytics) : null,
            hypotheticalReplayAnalytics: replayAnalytics ? serializeAnalytics(replayAnalytics) : null,
            recentTrades: filtered.slice(0, maxResults).map((t) => ({
              id: t.id,
              symbol: t.symbol,
              direction: t.direction,
              status: t.status,
              outcome: t.outcome,
              timeframe: t.timeframe,
              classification: t.classification,
              entryPrice: t.entryPrice,
              realizedPnl: t.realizedPnl,
              realizedRMultiple: t.realizedRMultiple ?? null,
              strategyName: t.strategyName || null,
              setupCategory: t.setupCategory || null,
              marketRegime: t.marketRegime || null,
              tags: t.tags,
            })),
            recentNotes: filteredNotes.slice(0, maxResults).map((n) => ({
              id: n.id,
              title: n.title,
              category: n.category,
              targetType: n.targetType,
              targetRef: n.targetRef,
              tags: n.tags,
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
        const includeProfiles = args.includeProfiles !== false;
        const maxTapeRaw = Number(args.maxTapeEntries);
        const maxTapeEntries = Number.isFinite(maxTapeRaw)
          ? Math.max(1, Math.min(30, Math.round(maxTapeRaw)))
          : 12;
        const maxDomRaw = Number(args.maxDomLevels);
        const maxDomLevels = Number.isFinite(maxDomRaw)
          ? Math.max(1, Math.min(15, Math.round(maxDomRaw)))
          : 5;

        const prov = detectBarVolumeProvenance(bars, chart);
        const lastBar = bars.length > 0 ? bars[bars.length - 1] : undefined;
        const stepMs = TF_MS[chart.tf] ?? 60_000;
        const nowMs = Date.now();
        const STALE_MS = 30_000;

        // Read ONLY already-active runtime snapshots — never open a second WebSocket.
        const adapter = params.adapter;
        const adapterDisconnected = adapter?.mode === 'disconnected';
        const trades =
          adapter && !prov.isSynthetic && !prov.isFxOrEquityOrCommodity && !adapterDisconnected
            ? adapter.getTrades(chart.symbol, prov.marketType).filter((t) => !t.isSynthetic)
            : [];
        const tradeQuality = adapter
          ? adapter.getTradeDataQuality(chart.symbol, prov.marketType)
          : null;
        const rawDom =
          adapter && !prov.isSynthetic && !prov.isFxOrEquityOrCommodity && !adapterDisconnected
            ? adapter.getLiveOrderBookState(chart.symbol, prov.marketType, undefined, lastBar)
            : null;
        const dom = rawDom && rawDom.depthMode !== 'synthetic-demo' ? rawDom : null;
        const legacyTape =
          adapter && !prov.isSynthetic && !prov.isFxOrEquityOrCommodity && !adapterDisconnected
            ? adapter.getTimeAndSales(chart.symbol, lastBar, prov.marketType)
            : null;

        // Real CVD / taker buy-sell analytics via computeOrderFlowAnalytics
        const cvdReport =
          !prov.isSynthetic && !prov.isFxOrEquityOrCommodity && (trades.length > 0 || prov.hasVerifiedTakerVolume)
            ? computeOrderFlowAnalytics({
                bars: bars.slice(-120),
                trades,
                stepMs,
                marketType: prov.marketType,
                symbol: chart.symbol,
                baseQuality: tradeQuality ?? undefined,
              })
            : null;

        // Real trade-derived Footprint (NEVER fabricate from OHLC bar approximations!)
        const footprintBars =
          !prov.isSynthetic && !prov.isFxOrEquityOrCommodity && trades.length > 0
            ? aggregateFootprintBars({
                bars: bars.slice(-20),
                trades,
                stepMs,
                marketType: prov.marketType,
                symbol: chart.symbol,
                baseQuality: tradeQuality ?? undefined,
              })
            : [];
        const latestFp = footprintBars.length > 0 ? footprintBars[footprintBars.length - 1] : null;

        // Real Time & Sales enrichment
        const tapeRes =
          !prov.isSynthetic &&
          !prov.isFxOrEquityOrCommodity &&
          (trades.length > 0 || (legacyTape && legacyTape.length > 0))
            ? filterAndEnrichTape({
                trades,
                legacyTape,
                marketType: prov.marketType,
                symbol: chart.symbol,
                nowMs,
              })
            : null;

        const vp =
          includeProfiles && bars.length >= 5 && !prov.isSynthetic
            ? calcVolumeProfile(bars.slice(-120), 24, 0.7)
            : null;
        const tpo =
          includeProfiles && bars.length >= 10 && !prov.isSynthetic
            ? calcTpoMarketProfile(bars.slice(-120), 24)
            : null;

        const domAgeMs = dom?.eventTimeMs ? Math.max(0, nowMs - dom.eventTimeMs) : null;
        const domIsStale =
          dom != null &&
          (dom.syncStatus === 'stale' ||
            dom.syncStatus === 'resyncing' ||
            dom.syncStatus === 'initializing' ||
            dom.syncStatus === 'unsupported' ||
            dom.syncStatus === 'synthetic' ||
            dom.depthMode === 'snapshot-only' ||
            (domAgeMs !== null && domAgeMs > STALE_MS));
        const domStatus: string = !adapter
          ? 'UNAVAILABLE_NO_ADAPTER'
          : adapterDisconnected
            ? 'UNAVAILABLE_DISCONNECTED'
            : prov.isSynthetic
              ? 'UNAVAILABLE_SYNTHETIC'
              : prov.isFxOrEquityOrCommodity
                ? 'UNAVAILABLE_ASSET_CLASS'
                : !dom
                  ? 'UNAVAILABLE_NO_SNAPSHOT'
                  : domIsStale
                    ? `STALE_${dom.syncStatus.toUpperCase()}`
                    : 'LIVE';

        const cvdStatus = !cvdReport
          ? 'UNAVAILABLE'
          : trades.length > 0
            ? 'AVAILABLE_FROM_TRADES'
            : prov.hasVerifiedTakerVolume
              ? 'AVAILABLE_FROM_BARS'
              : 'UNAVAILABLE';

        const footprintStatus = latestFp
          ? 'AVAILABLE_FROM_TRADES'
          : prov.hasVerifiedTakerVolume
            ? 'BAR_DELTA_ONLY_NO_TICK_FOOTPRINT'
            : 'UNAVAILABLE';

        const tapeStatus = tapeRes && tapeRes.entries.length > 0
          ? 'AVAILABLE'
          : adapterDisconnected
            ? 'UNAVAILABLE_DISCONNECTED'
            : 'UNAVAILABLE';

        const limitations: string[] = [];
        if (!adapter) {
          limitations.push('No runtime MarketDataAdapter connected; live trades, Tape, Footprint, and L2 DOM cannot be inspected.');
        }
        if (dom?.depthMode === 'snapshot-only') {
          limitations.push('L2 DOM is a point-in-time snapshot only (not a live differential WebSocket depth stream).');
        }
        if (domIsStale && dom?.depthMode !== 'snapshot-only') {
          limitations.push(`L2 DOM snapshot is stale or unsynced (syncStatus=${dom?.syncStatus ?? 'unknown'}).`);
        }
        if (trades.length === 0 && !prov.isSynthetic && !prov.isFxOrEquityOrCommodity) {
          limitations.push('No live aggTrades buffered in runtime memory; tick-level Footprint is unavailable.');
        }
        if (prov.isSynthetic || prov.isFxOrEquityOrCommodity) {
          limitations.push(prov.reason);
        }

        return {
          toolName,
          ok: true,
          summary: `Order-flow check on ${chart.symbol} (${prov.marketType}): overall=${prov.orderFlowStatus}, CVD=${cvdStatus}, Footprint=${footprintStatus}, Tape=${tapeStatus}, L2_DOM=${domStatus}.`,
          data: {
            symbol: chart.symbol,
            timeframe: chart.tf,
            marketType: prov.marketType,
            adapterConnected: Boolean(adapter),
            adapterMode: adapter?.mode ?? null,
            isSyntheticData: prov.isSynthetic,
            orderFlowStatus: prov.orderFlowStatus,
            cvdStatus,
            takerDeltaStatus: cvdReport ? 'AVAILABLE' : 'UNAVAILABLE',
            footprintStatus,
            tapeStatus,
            liveDomStatus: domStatus,
            reason: prov.reason,
            limitations,
            tradeQuality: tradeQuality
              ? {
                  exchange: tradeQuality.exchange,
                  dataSource: tradeQuality.dataSource,
                  classification: tradeQuality.classification,
                  completeness: tradeQuality.completeness,
                  connectionState: tradeQuality.connectionState,
                  lastUpdateMs: tradeQuality.lastUpdateMs,
                  notes: tradeQuality.notes,
                }
              : null,
            cvdSummary: cvdReport
              ? {
                  latestBarDelta: cvdReport.latestBarDelta,
                  latestDeltaPct: cvdReport.latestDeltaPct,
                  cumulativeCvd: cvdReport.cumulativeCvd,
                  sessionCvd: cvdReport.sessionCvd,
                  dailyCvd: cvdReport.dailyCvd,
                  buyVolumeTotal: cvdReport.buyVolumeTotal,
                  sellVolumeTotal: cvdReport.sellVolumeTotal,
                  buySharePct: cvdReport.buySharePct,
                  divergenceCount: cvdReport.divergences.length,
                  anomalyCount: cvdReport.anomalyIndices.length,
                  tradeCountUsed: trades.length,
                  source: cvdReport.quality.dataSource,
                  classification: cvdReport.quality.classification,
                }
              : null,
            footprintSummary: latestFp
              ? {
                  barTimeMs: latestFp.openTime,
                  totalDelta: latestFp.totalDelta,
                  totalBidVol: latestFp.totalBidVol,
                  totalAskVol: latestFp.totalAskVol,
                  totalVol: latestFp.totalVol,
                  pocPrice: latestFp.pocPrice,
                  stackedBuyZones: latestFp.stackedBuyZones,
                  stackedSellZones: latestFp.stackedSellZones,
                  levelCount: latestFp.levels.length,
                  coverageStatus: latestFp.coverageStatus,
                  source: 'trade_derived_aggTrades',
                }
              : null,
            timeAndSales: tapeRes
              ? {
                  totalBeforeFilter: tapeRes.totalBeforeFilter,
                  medianValue: tapeRes.medianValue,
                  largeThresholdValue: tapeRes.largeThresholdValue,
                  entries: tapeRes.entries.slice(0, maxTapeEntries).map((e) => ({
                    ts: e.ts,
                    px: e.px,
                    sz: e.sz,
                    side: e.side,
                    isLargeReportedTrade: e.isLargeReportedTrade,
                    source: e.source,
                  })),
                }
              : null,
            domSummary: dom
              ? {
                  exchange: dom.exchange,
                  depthMode: dom.depthMode,
                  syncStatus: dom.syncStatus,
                  isStale: domIsStale,
                  ageMs: domAgeMs,
                  eventTimeMs: dom.eventTimeMs,
                  mid: dom.mid,
                  bestBid: dom.bestBid,
                  bestAsk: dom.bestAsk,
                  spread: dom.spread,
                  spreadBps: dom.spreadBps,
                  bidDepthTotal: dom.bidDepthTotal,
                  askDepthTotal: dom.askDepthTotal,
                  depthImbalancePct: dom.depthImbalancePct,
                  topBids: dom.bids.slice(0, maxDomLevels),
                  topAsks: dom.asks.slice(0, maxDomLevels),
                  resyncCount: dom.resyncCount,
                  gapCount: dom.gapCount,
                  quality: dom.quality,
                }
              : null,
            volumeProfile: vp
              ? {
                  poc: vp.poc,
                  vah: vp.vah,
                  val: vp.val,
                  sourceNote: prov.hasVerifiedTakerVolume
                    ? 'Computed from real bar buy/sell taker volume.'
                    : 'Directional coloring is range/close-weighted bar estimate only (not verified taker delta).',
                }
              : null,
            tpoMarketProfile: tpo
              ? {
                  tpoPoc: tpo.tpoPoc,
                  tpoVah: tpo.tpoVah,
                  tpoVal: tpo.tpoVal,
                  ibHigh: tpo.ibHigh,
                  ibLow: tpo.ibLow,
                  rangeExtension: tpo.rangeExtension,
                  amtState: tpo.amtState,
                  singlePrintCount: tpo.singlePrintCount,
                }
              : null,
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

      case 'inspect_replay_state': {
        const snap = params.replaySnapshot ?? null;
        if (!snap) {
          return {
            toolName,
            ok: false,
            summary:
              'Replay runtime snapshot is unavailable in this context (replay snapshot provider is not connected). No replay bars or timestamps were verified or fabricated.',
            data: {
              status: 'unavailable',
              unavailable: true,
              active: false,
              playing: false,
              currentTimestampMs: null,
              currentTimestampIso: null,
              formattedTimestamp: null,
              activeSessionId: null,
              activeSessionName: null,
              noLookAheadEnforced: true,
              researchOnlyNote:
                'Historical replay is simulation/research only — no look-ahead bias, no live brokerage orders.',
              limitations: ['Replay runtime snapshot provider is not connected.'],
            },
          };
        }
        const pendingSummary =
          snap.warmup.pendingCount > 0
            ? `${snap.warmup.pendingCount} warming up (${snap.warmup.pendingLabels.join(', ')})`
            : 'all ready';
        const summary =
          snap.status === 'no_history'
            ? `Replay (${snap.chart.symbol} ${snap.chart.timeframe}): no historical bars loaded.`
            : snap.status === 'inactive'
              ? `Replay (${snap.chart.symbol} ${snap.chart.timeframe}): inactive. Loaded coverage: ${snap.coverage.totalBars} bars (${snap.coverage.coverageStartIso ?? '—'} → ${snap.coverage.coverageEndIso ?? '—'}), gaps=${snap.gaps.count}, speed=${snap.speedLabel}.`
              : `Replay ACTIVE (${snap.playing ? 'PLAYING' : 'PAUSED'}) ${snap.chart.symbol} ${snap.chart.timeframe} @ ${snap.formattedTimestamp ?? snap.currentTimestampIso ?? '—'} | visible=${snap.coverage.visibleBars}/${snap.coverage.totalBars} (idx=${snap.coverage.currentIndex ?? '—'}) | speed=${snap.speedLabel} | gaps=${snap.gaps.count} | warmup=${pendingSummary} | markers(past-only)=${snap.markers.totalPastOnly} (verified_exchange_history=${snap.markers.verifiedExchangeHistoryCount}, manual_historical=${snap.markers.manualHistoricalTradesCount}, hypothetical_trades=${snap.markers.hypotheticalReplayTradesCount}, annotations=${snap.markers.replayAnnotationsCount})${snap.coverage.outOfCoverage ? ' | OUT_OF_COVERAGE' : ''}.`;
        return {
          toolName,
          ok: true,
          summary,
          data: snap as unknown as Record<string, unknown>,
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
  operation: 'create' | 'modify' | 'pause' | 'resume' | 'delete';
  alertId?: string;
  name?: string;
  symbol?: string;
  marketType?: MarketType;
  timeframe?: Timeframe;
  conditionId?: string;
  conditionLeafId?: string;
  price?: number;
  threshold?: number;
  period?: number;
  fastPeriod?: number;
  slowPeriod?: number;
  lookback?: number;
  multiplier?: number;
  note?: string;
}

function replaceConditionLeafInTree(
  node: AlertConditionNode,
  targetLeafId: string,
  updater: (leaf: AlertConditionLeaf) => AlertConditionLeaf
): { node: AlertConditionNode; replaced: boolean } {
  if (node.kind === 'condition') {
    if (node.id === targetLeafId) {
      return { node: updater(node), replaced: true };
    }
    return { node, replaced: false };
  }
  let replaced = false;
  const nextChildren = node.children.map((child) => {
    const res = replaceConditionLeafInTree(child, targetLeafId, updater);
    if (res.replaced) replaced = true;
    return res.node;
  });
  return {
    node: replaced ? { ...node, children: nextChildren } : node,
    replaced,
  };
}

export function executeManageAlertAction(
  action: ManageAlertActionInput,
  fallbackChart: { symbol: string; tf: Timeframe; marketType?: MarketType },
  alertManager?: AlertEngineManager | null
): { ok: boolean; message: string; alert?: InstitutionalAlert } {
  const manager = alertManager ?? new AlertEngineManager(new LocalAlertStorageAdapter());
  const prevStorageErr = manager.getSnapshot().lastStorageError;
  const currentAlerts = manager.getSnapshot().alerts;

  if (action.operation === 'create') {
    const symbol = (action.symbol || fallbackChart.symbol).trim().toUpperCase();
    const timeframe = action.timeframe || fallbackChart.tf;
    const marketType = action.marketType || fallbackChart.marketType || 'spot';
    let draft: InstitutionalAlert;
    const condId = action.conditionId?.trim() as AlertConditionId | undefined;
    if (condId) {
      const meta = ALERT_CONDITION_MAP[condId];
      if (!meta) {
        return {
          ok: false,
          message: `Unsupported alert conditionId "${condId}".`,
        };
      }
      const thresholdVal =
        action.threshold !== undefined ? action.threshold : action.price;
      const leaf = createConditionLeaf(condId, timeframe, {
        ...(thresholdVal !== undefined ? { threshold: thresholdVal } : {}),
        ...(action.period !== undefined ? { period: action.period } : {}),
        ...(action.fastPeriod !== undefined ? { fastPeriod: action.fastPeriod } : {}),
        ...(action.slowPeriod !== undefined ? { slowPeriod: action.slowPeriod } : {}),
        ...(action.lookback !== undefined ? { lookback: action.lookback } : {}),
        ...(action.multiplier !== undefined ? { multiplier: action.multiplier } : {}),
        evalTiming: 'closed_bar',
      });
      const now = Date.now();
      draft = {
        ...createQuickPriceAlert({
          symbol,
          marketType,
          timeframe,
          price: thresholdVal ?? 1,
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

    manager.upsertAlert(draft);
    const snap = manager.getSnapshot();
    const stored = snap.alerts.find((a) => a.id === draft.id);
    if (!stored) {
      return { ok: false, message: 'Alert was not visible in AlertEngineManager after create.' };
    }
    if (snap.lastStorageError && snap.lastStorageError !== prevStorageErr) {
      return {
        ok: false,
        message: `Alert created in memory but storage failed: ${snap.lastStorageError}`,
        alert: stored,
      };
    }
    return { ok: true, message: `Created alert "${stored.name}" (${stored.id}).`, alert: stored };
  }

  if (!action.alertId) {
    return { ok: false, message: `Alert operation "${action.operation}" requires an alertId.` };
  }
  const target = currentAlerts.find((a) => a.id === action.alertId);
  if (!target) {
    return { ok: false, message: `Alert "${action.alertId}" was not found.` };
  }

  if (action.operation === 'delete') {
    manager.deleteAlerts([action.alertId]);
    const snap = manager.getSnapshot();
    if (snap.alerts.some((a) => a.id === action.alertId)) {
      return { ok: false, message: `Failed to delete alert "${target.name}".` };
    }
    if (snap.lastStorageError && snap.lastStorageError !== prevStorageErr) {
      return { ok: false, message: `Alert removed from memory but storage failed: ${snap.lastStorageError}` };
    }
    return { ok: true, message: `Deleted alert "${target.name}".` };
  }

  if (action.operation === 'modify') {
    const hasLeafChange =
      action.conditionId !== undefined ||
      action.timeframe !== undefined ||
      action.price !== undefined ||
      action.threshold !== undefined ||
      action.period !== undefined ||
      action.fastPeriod !== undefined ||
      action.slowPeriod !== undefined ||
      action.lookback !== undefined ||
      action.multiplier !== undefined;

    let nextRootGroup = target.rootGroup;
    if (hasLeafChange) {
      const leaves = collectConditionLeafList(target.rootGroup);
      let targetLeaf: AlertConditionLeaf | undefined;
      if (action.conditionLeafId) {
        targetLeaf = leaves.find((l) => l.id === action.conditionLeafId);
        if (!targetLeaf) {
          return {
            ok: false,
            message: `Condition leaf "${action.conditionLeafId}" was not found in alert "${target.name}".`,
          };
        }
      } else if (leaves.length === 1) {
        targetLeaf = leaves[0];
      } else if (action.conditionId) {
        const matches = leaves.filter((l) => l.conditionId === action.conditionId);
        if (matches.length === 1) {
          targetLeaf = matches[0];
        } else {
          return {
            ok: false,
            message: `Alert "${target.name}" has ${leaves.length} condition leaves. Please specify an exact conditionLeafId so the rest of the AND/OR/NOT tree is preserved safely.`,
          };
        }
      } else {
        return {
          ok: false,
          message: `Alert "${target.name}" has ${leaves.length} condition leaves. Please specify an exact conditionLeafId before modifying condition parameters.`,
        };
      }

      const nextCondId = (action.conditionId?.trim() || targetLeaf.conditionId) as AlertConditionId;
      const condMeta = ALERT_CONDITION_MAP[nextCondId];
      if (!condMeta) {
        return {
          ok: false,
          message: `Unsupported alert conditionId "${nextCondId}".`,
        };
      }
      const nextThreshold =
        action.threshold !== undefined
          ? action.threshold
          : action.price !== undefined
            ? action.price
            : targetLeaf.threshold;

      const updatedTree = replaceConditionLeafInTree(target.rootGroup, targetLeaf.id, (leaf) => ({
        ...leaf,
        conditionId: nextCondId,
        category: condMeta.category,
        ...(action.timeframe !== undefined ? { timeframe: action.timeframe } : {}),
        ...(nextThreshold !== undefined ? { threshold: nextThreshold } : {}),
        ...(action.period !== undefined ? { period: action.period } : {}),
        ...(action.fastPeriod !== undefined ? { fastPeriod: action.fastPeriod } : {}),
        ...(action.slowPeriod !== undefined ? { slowPeriod: action.slowPeriod } : {}),
        ...(action.lookback !== undefined ? { lookback: action.lookback } : {}),
        ...(action.multiplier !== undefined ? { multiplier: action.multiplier } : {}),
      }));
      if (!updatedTree.replaced) {
        return {
          ok: false,
          message: `Failed to locate condition leaf "${targetLeaf.id}" inside alert "${target.name}".`,
        };
      }
      nextRootGroup = updatedTree.node as InstitutionalAlert['rootGroup'];
    }

    const updatedAlert: InstitutionalAlert = {
      ...target,
      ...(action.name !== undefined && action.name.trim() ? { name: action.name.trim() } : {}),
      ...(action.note !== undefined ? { note: action.note } : {}),
      target: {
        ...target.target,
        ...(action.symbol !== undefined && action.symbol.trim()
          ? { symbol: action.symbol.trim().toUpperCase() }
          : {}),
        ...(action.marketType !== undefined ? { marketType: action.marketType } : {}),
      },
      rootGroup: nextRootGroup,
      updatedAtMs: Date.now(),
    };

    const validation = validateAlertDefinition(updatedAlert);
    if (!validation.valid) {
      return {
        ok: false,
        message: `Alert validation failed: ${validation.errors.join(' ')}`,
      };
    }

    manager.upsertAlert(updatedAlert);
    const snap = manager.getSnapshot();
    const verified = snap.alerts.find((a) => a.id === updatedAlert.id);
    if (!verified) {
      return { ok: false, message: `Modified alert "${updatedAlert.id}" was not found in AlertEngineManager.` };
    }
    if (snap.lastStorageError && snap.lastStorageError !== prevStorageErr) {
      return {
        ok: false,
        message: `Alert modified in memory but storage failed: ${snap.lastStorageError}`,
        alert: verified,
      };
    }
    return { ok: true, message: `Modified alert "${verified.name}" (${verified.id}).`, alert: verified };
  }

  const nextStatus: AlertStatus = action.operation === 'pause' ? 'paused' : 'active';
  manager.bulkSetStatus([action.alertId], nextStatus);
  const snap = manager.getSnapshot();
  const updated = snap.alerts.find((a) => a.id === action.alertId);
  if (!updated || updated.status !== nextStatus) {
    return { ok: false, message: `Failed to update status for alert "${target.name}".` };
  }
  if (snap.lastStorageError && snap.lastStorageError !== prevStorageErr) {
    return {
      ok: false,
      message: `Alert status updated in memory but storage failed: ${snap.lastStorageError}`,
      alert: updated,
    };
  }
  return {
    ok: true,
    message: `${action.operation === 'pause' ? 'Paused' : 'Resumed'} alert "${updated.name}".`,
    alert: updated,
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

export interface WorkspaceMutationHandlers {
  setDockLocation?: (moduleId: DockableModuleId, loc: DockLocation) => { ok: boolean; message: string };
  switchWorkspace?: (workspaceId: string) => { ok: boolean; message: string };
  applyTemplate?: (templateId: string) => { ok: boolean; message: string };
}

export function executeManageWorkspaceSettingsAction(
  action: ManageWorkspaceSettingsActionInput,
  handlers?: WorkspaceMutationHandlers
): { ok: boolean; message: string } {
  if (action.operation === 'set_dock_location') {
    if (!action.dockModule || !(action.dockModule in DOCKABLE_MODULE_META)) {
      return { ok: false, message: `Unknown dockable module "${String(action.dockModule ?? '')}".` };
    }
    const loc = action.dockLocation;
    if (loc !== 'docked' && loc !== 'floating' && loc !== 'popout') {
      return { ok: false, message: 'dockLocation must be "docked", "floating", or "popout".' };
    }
    if (!handlers?.setDockLocation) {
      return {
        ok: false,
        message: 'Workspace operation could not execute because the application handler is not connected.',
      };
    }
    return handlers.setDockLocation(action.dockModule, loc);
  }

  if (action.operation === 'switch_workspace') {
    if (!action.workspaceId) {
      return { ok: false, message: 'switch_workspace requires a workspaceId.' };
    }
    if (!handlers?.switchWorkspace) {
      return {
        ok: false,
        message: 'Workspace operation could not execute because the application handler is not connected.',
      };
    }
    return handlers.switchWorkspace(action.workspaceId);
  }

  if (action.operation === 'apply_template') {
    if (!action.templateId) {
      return { ok: false, message: 'apply_template requires a templateId.' };
    }
    if (!handlers?.applyTemplate) {
      return {
        ok: false,
        message: 'Workspace operation could not execute because the application handler is not connected.',
      };
    }
    return handlers.applyTemplate(action.templateId);
  }

  return { ok: false, message: `Unsupported workspace operation "${String(action.operation)}".` };
}
