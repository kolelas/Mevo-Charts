/**
 * MEVO CHARTS AI — Real Codebase Feature Discovery Adapters (Terminal-Wide)
 *
 * Scans live authoritative MEVO catalogs, module metadata, docking registry,
 * settings index, keyboard shortcuts, alert delivery channels, timeframes,
 * UI modals/panels, AI tool schemas, and broker readiness so every supported
 * terminal capability is discovered and checked against granular features.
 */

import { CHART_SETTINGS_INDEX } from '../../../components/settings/chartSettingsIndex.ts';
import { IND_CATALOG } from '../../../engine/indicators.ts';
import { ALERT_CONDITION_CATALOG, DELIVERY_PROVIDERS } from '../../alerts/catalog.ts';
import { brokerRegistry } from '../../broker/registry.ts';
import { CHART_TYPE_DOCS } from '../../chartTypes.ts';
import { DOCKABLE_MODULE_META } from '../../docking/dockingManager.ts';
import { DRAWING_TOOL_CATALOG, DRAWING_TOOLBOX_ENTRIES } from '../../drawings/catalog.ts';
import { KNOWLEDGE_DOMAINS } from '../../knowledge/sources.ts';
import { REPLAY_SPEED_OPTIONS } from '../../replay/types.ts';
import { BUILTIN_RANKING_PROFILES, BUILTIN_SCAN_TEMPLATES } from '../../scanner/templates.ts';
import { DEFAULT_SHORTCUTS } from '../../shortcuts.ts';
import { ALL_TIMEFRAMES } from '../../timeframes.ts';
import {
  MEVO_CHART_TOOLS,
  MEVO_CLARIFICATION_TOOLS,
  VALID_MODULE_ENUM,
} from '../../../../server/aiTools.ts';
import { DEFAULT_VERIFIED_SOURCE_PATHS } from './validation.ts';
import type { FeatureCapabilityDefinition, FeatureDiscoveryItem } from './types.ts';

/**
 * Verified source files actually present in this repository and cross-checked
 * during discovery & validation.
 */
export const VERIFIED_SOURCE_FILE_MANIFEST: readonly string[] = Array.from(
  DEFAULT_VERIFIED_SOURCE_PATHS
);

const MODULE_MAP_BY_ENUM: Readonly<Record<string, string[]>> = {
  indicators: ['indicators.library_modal'],
  alerts: ['alerts.builder_and_creation', 'alerts.lifecycle_and_inspection'],
  scanner: ['scanner.modal_and_inspection'],
  journal: ['journal.workspace_and_query'],
  calendar: ['calendar.economic_workspace'],
  fundamentals: ['fundamentals.terminal_snapshot'],
  script_studio: ['script_studio.ide_and_language'],
  quant_lab: ['quant_lab.backtest_and_walkforward'],
  replay: ['replay.activate_ui'],
  replay_sessions: ['replay.sessions_open_modal'],
  workspace: ['workspace.manager_and_persistence'],
  settings: ['settings.global_modal_tabs'],
  intelligence_hub: ['intelligence.hub_and_packages'],
};

const DOCK_MAP_BY_ID: Readonly<Record<string, string[]>> = {
  chart: ['chart.canvas_engine', 'workspace.docking_panels'],
  indicators: ['indicators.library_modal', 'workspace.docking_panels'],
  alerts: ['alerts.builder_and_creation', 'workspace.docking_panels'],
  scanner: ['scanner.modal_and_inspection', 'workspace.docking_panels'],
  journal: ['journal.workspace_and_query', 'workspace.docking_panels'],
  calendar: ['calendar.economic_workspace', 'workspace.docking_panels'],
  fundamentals: ['fundamentals.terminal_snapshot', 'workspace.docking_panels'],
  script_studio: ['script_studio.ide_and_language', 'workspace.docking_panels'],
  quant_lab: ['quant_lab.backtest_and_walkforward', 'workspace.docking_panels'],
  intelligence_hub: ['intelligence.hub_and_packages', 'workspace.docking_panels'],
  replay: ['replay.sessions_open_modal', 'workspace.docking_panels'],
  replay_sessions: ['replay.sessions_open_modal', 'workspace.docking_panels'],
  workspace: ['workspace.manager_and_persistence', 'workspace.docking_panels'],
  settings: ['settings.global_modal_tabs', 'workspace.docking_panels'],
  ai_drawer: ['ai.readonly_inspection_suite', 'workspace.docking_panels'],
  ai: ['ai.readonly_inspection_suite', 'workspace.docking_panels'],
  objectTree: ['drawings.object_tree_and_layers', 'workspace.docking_panels'],
  object_tree: ['drawings.object_tree_and_layers', 'workspace.docking_panels'],
  notifications: ['alerts.local_notification_centre', 'workspace.docking_panels'],
  rightDock: ['workspace.docking_panels'],
  bottomDock: ['workspace.docking_panels'],
};

const MODAL_SURFACE_MANIFEST: ReadonlyArray<{
  id: string;
  moduleId: string;
  name: string;
  surfaceType: FeatureDiscoveryItem['surfaceType'];
  sourceFilePath: string;
  mappedFeatureIds: string[];
}> = [
  { id: 'SettingsModal', moduleId: 'settings', name: 'UI Modal: SettingsModal', surfaceType: 'modal', sourceFilePath: 'src/components/SettingsModal.tsx', mappedFeatureIds: ['settings.global_modal_tabs'] },
  { id: 'ChartSettingsPanel', moduleId: 'settings', name: 'UI Panel: ChartSettingsPanel', surfaceType: 'panel', sourceFilePath: 'src/components/settings/ChartSettingsPanel.tsx', mappedFeatureIds: ['settings.chart_settings_panel'] },
  { id: 'DrawingPropertiesPanel', moduleId: 'drawings', name: 'UI Panel: DrawingPropertiesPanel', surfaceType: 'panel', sourceFilePath: 'src/components/DrawingPropertiesPanel.tsx', mappedFeatureIds: ['drawings.edit_style_and_properties'] },
  { id: 'IndicatorModal', moduleId: 'indicators', name: 'UI Modal: IndicatorModal', surfaceType: 'modal', sourceFilePath: 'src/components/IndicatorModal.tsx', mappedFeatureIds: ['indicators.library_modal'] },
  { id: 'ScriptStudioModal', moduleId: 'script_studio', name: 'UI Modal: ScriptStudioModal', surfaceType: 'modal', sourceFilePath: 'src/components/ScriptStudioModal.tsx', mappedFeatureIds: ['script_studio.ide_and_language'] },
  { id: 'QuantLabModal', moduleId: 'quant_lab', name: 'UI Modal: QuantLabModal', surfaceType: 'modal', sourceFilePath: 'src/components/quant/QuantLabModal.tsx', mappedFeatureIds: ['quant_lab.backtest_and_walkforward'] },
  { id: 'MarketScannerModal', moduleId: 'scanner', name: 'UI Modal: MarketScannerModal', surfaceType: 'modal', sourceFilePath: 'src/components/scanner/MarketScannerModal.tsx', mappedFeatureIds: ['scanner.modal_and_inspection'] },
  { id: 'FundamentalModal', moduleId: 'fundamentals', name: 'UI Modal: FundamentalModal', surfaceType: 'modal', sourceFilePath: 'src/components/fundamentals/FundamentalModal.tsx', mappedFeatureIds: ['fundamentals.terminal_snapshot'] },
  { id: 'JournalWorkspaceModal', moduleId: 'journal', name: 'UI Modal: JournalWorkspaceModal', surfaceType: 'modal', sourceFilePath: 'src/components/journal/JournalWorkspaceModal.tsx', mappedFeatureIds: ['journal.workspace_and_query'] },
  { id: 'AlertBuilderModal', moduleId: 'alerts', name: 'UI Modal: AlertBuilderModal', surfaceType: 'modal', sourceFilePath: 'src/components/alerts/AlertBuilderModal.tsx', mappedFeatureIds: ['alerts.builder_and_creation'] },
  { id: 'NotificationCentre', moduleId: 'alerts', name: 'UI Panel: NotificationCentre', surfaceType: 'panel', sourceFilePath: 'src/components/alerts/NotificationCentre.tsx', mappedFeatureIds: ['alerts.local_notification_centre'] },
  { id: 'KnowledgeCentreModal', moduleId: 'knowledge_centre', name: 'UI Modal: KnowledgeCentreModal', surfaceType: 'modal', sourceFilePath: 'src/components/knowledge/KnowledgeCentreModal.tsx', mappedFeatureIds: ['knowledge.centre_and_domains'] },
  { id: 'IntelligenceHubModal', moduleId: 'intelligence_hub', name: 'UI Modal: IntelligenceHubModal', surfaceType: 'modal', sourceFilePath: 'src/components/intelligence/IntelligenceHubModal.tsx', mappedFeatureIds: ['intelligence.hub_and_packages'] },
  { id: 'CalendarWorkspace', moduleId: 'calendar', name: 'UI Modal: CalendarWorkspace', surfaceType: 'modal', sourceFilePath: 'src/components/calendar/CalendarWorkspace.tsx', mappedFeatureIds: ['calendar.economic_workspace'] },
  { id: 'EventDetailModal', moduleId: 'calendar', name: 'UI Modal: EventDetailModal', surfaceType: 'modal', sourceFilePath: 'src/components/calendar/EventDetailModal.tsx', mappedFeatureIds: ['calendar.economic_workspace'] },
  { id: 'ReplayControlBar', moduleId: 'replay', name: 'UI Bar: ReplayControlBar', surfaceType: 'panel', sourceFilePath: 'src/components/replay/ReplayControlBar.tsx', mappedFeatureIds: ['replay.activate_ui'] },
  { id: 'ReplaySessionsModal', moduleId: 'replay', name: 'UI Modal: ReplaySessionsModal', surfaceType: 'modal', sourceFilePath: 'src/components/replay/ReplaySessionsModal.tsx', mappedFeatureIds: ['replay.sessions_open_modal'] },
  { id: 'CompareModal', moduleId: 'chart', name: 'UI Modal: CompareModal', surfaceType: 'modal', sourceFilePath: 'src/components/Modals.tsx', mappedFeatureIds: ['chart.compare_overlay'] },
  { id: 'InsertPopover', moduleId: 'workspace', name: 'UI Popover: InsertPopover', surfaceType: 'panel', sourceFilePath: 'src/components/Modals.tsx', mappedFeatureIds: ['workspace.module_navigation'] },
  { id: 'ShortcutsModal', moduleId: 'settings', name: 'UI Modal: ShortcutsModal', surfaceType: 'modal', sourceFilePath: 'src/components/Modals.tsx', mappedFeatureIds: ['settings.keyboard_shortcuts'] },
  { id: 'GoogleDriveAuditModal', moduleId: 'integrations', name: 'UI Modal: GoogleDriveAuditModal', surfaceType: 'modal', sourceFilePath: 'src/components/GoogleDriveAuditModal.tsx', mappedFeatureIds: ['integrations.google_drive_audit'] },
  { id: 'WorkspaceManagerModal', moduleId: 'workspace', name: 'UI Modal: WorkspaceManagerModal', surfaceType: 'modal', sourceFilePath: 'src/components/Modals.tsx', mappedFeatureIds: ['workspace.manager_and_persistence'] },
  { id: 'SymbolSelectorModal', moduleId: 'chart', name: 'UI Modal: SymbolSelectorModal', surfaceType: 'modal', sourceFilePath: 'src/components/SymbolSelectorModal.tsx', mappedFeatureIds: ['chart.symbol_selector'] },
  { id: 'ObjectTreePanel', moduleId: 'drawings', name: 'UI Panel: ObjectTreePanel', surfaceType: 'panel', sourceFilePath: 'src/components/ObjectTreePanel.tsx', mappedFeatureIds: ['drawings.object_tree_and_layers'] },
  { id: 'MevoAiDrawer', moduleId: 'ai_tools', name: 'UI Panel: MevoAiDrawer', surfaceType: 'panel', sourceFilePath: 'src/components/MevoAiDrawer.tsx', mappedFeatureIds: ['ai.readonly_inspection_suite', 'ai.protected_mutation_lifecycle', 'ai.terminal_chart_mutators'] },
];

const TRANSFORMED_CHART_TYPE_IDS = new Set([
  'heikin',
  'renko',
  'range',
  'linebreak',
  'kagi',
  'pnf',
]);

function mapIndicatorFeatureId(id: string, cat: string): string {
  if (id === 'vwap' || id === 'avwap') return 'indicators.vwap_anchored_overlays';
  switch (cat) {
    case 'Trend':
      return 'indicators.trend_moving_averages';
    case 'Volatility':
      return 'indicators.volatility_channels';
    case 'Structure':
      return 'indicators.structure_trend_overlays';
    case 'Momentum':
      return 'indicators.momentum_oscillators';
    case 'Volume':
      return 'indicators.volume_orderflow_indicators';
    default:
      return 'indicators.library_modal';
  }
}

function mapDrawingFeatureId(category: string): string {
  switch (category) {
    case 'cursor':
      return 'drawings.toolbox_modes_and_cursor';
    case 'lines':
      return 'drawings.lines_rays_channels';
    case 'fib':
      return 'drawings.fib_and_gann_tools';
    case 'shapes':
      return 'drawings.shapes_and_regions';
    case 'analysis':
      return 'drawings.patterns_and_forecast';
    default:
      return 'drawings.toolbox_toggles_and_actions';
  }
}

function mapAlertConditionFeatureId(category: string): string {
  switch (category) {
    case 'price':
      return 'alerts.price_threshold_conditions';
    case 'indicator':
      return 'alerts.indicator_conditions';
    case 'structure':
    case 'volume':
      return 'alerts.structure_and_volume_conditions';
    default:
      return 'alerts.builder_and_creation';
  }
}

export function discoverTerminalFeatures(
  registeredFeatures: readonly FeatureCapabilityDefinition[] = []
): FeatureDiscoveryItem[] {
  const featureById = new Set(registeredFeatures.map((f) => f.id));
  const featuresByTool = new Map<string, string[]>();

  const registerToolBinding = (toolName: string, featureId: string) => {
    const existing = featuresByTool.get(toolName) ?? [];
    if (!existing.includes(featureId)) {
      existing.push(featureId);
      featuresByTool.set(toolName, existing);
    }
  };

  for (const f of registeredFeatures) {
    if (f.handlerOrToolName) {
      registerToolBinding(f.handlerOrToolName, f.id);
    }
    for (const contract of f.apiOrToolContracts) {
      if (featureById.has(f.id) && MEVO_CHART_TOOLS.some((t) => t.name === contract)) {
        registerToolBinding(contract, f.id);
      }
    }
  }

  const resolveIds = (candidates: readonly string[]): string[] =>
    candidates.filter((id) => featureById.has(id));

  const mapProps = (candidates: readonly string[]) => {
    const resolved = resolveIds(candidates);
    return resolved.length > 0
      ? { mappedFeatureId: resolved[0], mappedFeatureIds: resolved }
      : {};
  };

  const items: FeatureDiscoveryItem[] = [];

  // 1. Registered Replay subsystem features (mapped 1:1)
  for (const f of registeredFeatures) {
    if (f.moduleId === 'replay') {
      items.push({
        id: `disc:${f.id}`,
        sourceAdapter: 'replay_registry_and_ui_surface',
        surfaceType: f.surfaceType,
        moduleId: 'replay',
        name: f.name,
        sourceFilePaths: f.sourceFilePaths,
        description: f.description,
        ...(f.handlerOrToolName ? { handlerOrToolName: f.handlerOrToolName } : {}),
        mappedFeatureId: f.id,
        mappedFeatureIds: [f.id],
        isSupported: f.isSupported,
      });
    }
  }

  // 2. Navigation target modules (VALID_MODULE_ENUM)
  for (const modId of VALID_MODULE_ENUM) {
    items.push({
      id: `disc:module:${modId}`,
      sourceAdapter: 'server_valid_module_enum',
      surfaceType: 'application_module',
      moduleId: modId,
      name: `Module Target: ${modId}`,
      sourceFilePaths: ['server/aiTools.ts', 'src/App.tsx'],
      description: `Navigable MEVO terminal module "${modId}" registered in VALID_MODULE_ENUM.`,
      handlerOrToolName: 'open_module',
      ...mapProps([...(MODULE_MAP_BY_ENUM[modId] ?? []), 'workspace.module_navigation']),
      isSupported: true,
    });
  }

  // 3. Dockable UI Modules (DOCKABLE_MODULE_META)
  for (const [dockId, meta] of Object.entries(DOCKABLE_MODULE_META)) {
    const mappedCandidates = DOCK_MAP_BY_ID[dockId] ?? ['workspace.docking_panels'];
    items.push({
      id: `disc:dock:${dockId}`,
      sourceAdapter: 'docking_manager_meta',
      surfaceType: 'panel',
      moduleId: dockId,
      name: `Dockable Surface: ${meta.label}`,
      sourceFilePaths: ['src/engine/docking/dockingManager.ts'],
      description: `Dock/float/popout panel "${meta.label}" (${meta.defaultWidth}x${meta.defaultHeight}).`,
      ...mapProps(mappedCandidates),
      isSupported: true,
    });
  }

  // 4. Verified UI Modals & Interactive Panels
  for (const modal of MODAL_SURFACE_MANIFEST) {
    items.push({
      id: `disc:ui:${modal.id}`,
      sourceAdapter: 'ui_modal_and_panel_manifest',
      surfaceType: modal.surfaceType,
      moduleId: modal.moduleId,
      name: modal.name,
      sourceFilePaths: [modal.sourceFilePath],
      description: `Verified interactive MEVO component surface ${modal.id}.`,
      ...mapProps(modal.mappedFeatureIds),
      isSupported: true,
    });
  }

  // 5. Native AI Tool Contracts (MEVO_CHART_TOOLS + MEVO_CLARIFICATION_TOOLS)
  for (const tool of [...MEVO_CHART_TOOLS, ...MEVO_CLARIFICATION_TOOLS]) {
    const bound = featuresByTool.get(tool.name) ?? [];
    items.push({
      id: `disc:tool:${tool.name}`,
      sourceAdapter: 'mevo_ai_tool_declarations',
      surfaceType: 'operation',
      moduleId: tool.name.includes('replay') ? 'replay' : 'ai_tools',
      name: `AI Tool: ${tool.name}`,
      sourceFilePaths: ['server/aiTools.ts'],
      description: tool.description,
      handlerOrToolName: tool.name,
      ...mapProps(bound),
      isSupported: true,
    });
  }

  // 6. Indicators Catalog (IND_CATALOG)
  for (const ind of IND_CATALOG) {
    items.push({
      id: `disc:indicator:${ind.id}`,
      sourceAdapter: 'ind_catalog',
      surfaceType: 'catalog_capability',
      moduleId: 'indicators',
      name: `Indicator: ${ind.name}`,
      sourceFilePaths: ['src/engine/indicators.ts'],
      description: `Built-in ${ind.cat} indicator (${ind.full}).`,
      handlerOrToolName: 'add_indicator',
      ...mapProps([mapIndicatorFeatureId(ind.id, ind.cat)]),
      isSupported: true,
    });
  }

  // 7. Chart Types (CHART_TYPE_DOCS)
  for (const ct of CHART_TYPE_DOCS) {
    const mappedId = TRANSFORMED_CHART_TYPE_IDS.has(ct.id)
      ? 'chart.transformed_series_types'
      : 'chart.standard_series_types';
    items.push({
      id: `disc:chart_type:${ct.id}`,
      sourceAdapter: 'chart_type_docs',
      surfaceType: 'catalog_capability',
      moduleId: 'chart',
      name: `Chart Type: ${ct.label}`,
      sourceFilePaths: ['src/engine/chartTypes.ts'],
      description: ct.rule,
      handlerOrToolName: 'set_chart',
      ...mapProps([mappedId]),
      isSupported: true,
    });
  }

  // 8. Timeframes (ALL_TIMEFRAMES)
  for (const tf of ALL_TIMEFRAMES) {
    items.push({
      id: `disc:timeframe:${tf}`,
      sourceAdapter: 'all_timeframes',
      surfaceType: 'catalog_capability',
      moduleId: 'chart',
      name: `Timeframe: ${tf}`,
      sourceFilePaths: ['src/engine/timeframes.ts'],
      description: `Supported chart timeframe / resampling interval "${tf}".`,
      handlerOrToolName: 'set_chart',
      ...mapProps(['chart.timeframes_and_resampling']),
      isSupported: true,
    });
  }

  // 9. Drawing Tools (DRAWING_TOOL_CATALOG = 82) + General Toolbox Controls (7)
  for (const dt of DRAWING_TOOL_CATALOG) {
    items.push({
      id: `disc:drawing:${dt.id}`,
      sourceAdapter: 'drawing_tool_catalog',
      surfaceType: 'catalog_capability',
      moduleId: 'drawings',
      name: `Drawing Tool: ${dt.name}`,
      sourceFilePaths: ['src/engine/drawings/catalog.ts'],
      description: `${dt.category} drawing tool (${dt.anchors} anchor points).`,
      handlerOrToolName: 'add_drawing',
      ...mapProps([mapDrawingFeatureId(dt.category)]),
      isSupported: true,
    });
  }

  for (const entry of DRAWING_TOOLBOX_ENTRIES) {
    if (entry.kind === 'draw') continue;
    items.push({
      id: `disc:drawing_control:${entry.id}`,
      sourceAdapter: 'drawing_toolbox_controls',
      surfaceType: entry.kind === 'toggle' ? 'control' : 'operation',
      moduleId: 'drawings',
      name: `Drawing Control: ${entry.name}`,
      sourceFilePaths: ['src/engine/drawings/catalog.ts'],
      description: entry.description,
      ...mapProps(['drawings.toolbox_toggles_and_actions']),
      isSupported: true,
    });
  }

  // 10. Alert Conditions (53) + Delivery Channels (6: 3 local supported + 3 external unsupported)
  for (const ac of ALERT_CONDITION_CATALOG) {
    items.push({
      id: `disc:alert_condition:${ac.id}`,
      sourceAdapter: 'alert_condition_catalog',
      surfaceType: 'catalog_capability',
      moduleId: 'alerts',
      name: `Alert Condition: ${ac.label}`,
      sourceFilePaths: ['src/engine/alerts/catalog.ts'],
      description: ac.description,
      handlerOrToolName: 'create_alert',
      ...mapProps([mapAlertConditionFeatureId(ac.category)]),
      isSupported: true,
    });
  }

  for (const provider of DELIVERY_PROVIDERS) {
    items.push({
      id: `disc:alert_delivery:${provider.id}`,
      sourceAdapter: 'alert_delivery_providers',
      surfaceType: 'integration',
      moduleId: 'alerts',
      name: `Alert Delivery: ${provider.label}`,
      sourceFilePaths: ['src/engine/alerts/catalog.ts'],
      description: provider.description,
      ...mapProps([
        provider.implemented ? 'alerts.local_notification_centre' : 'alerts.external_delivery_relay',
      ]),
      isSupported: provider.implemented,
    });
  }

  // 11. Scanner Templates (10) & Ranking Profiles (4)
  for (const tpl of BUILTIN_SCAN_TEMPLATES) {
    items.push({
      id: `disc:scan_template:${tpl.id}`,
      sourceAdapter: 'scanner_templates',
      surfaceType: 'catalog_capability',
      moduleId: 'scanner',
      name: `Scan Template: ${tpl.name}`,
      sourceFilePaths: ['src/engine/scanner/templates.ts'],
      description: tpl.description,
      handlerOrToolName: 'run_market_scanner',
      ...mapProps(['scanner.builtin_templates']),
      isSupported: true,
    });
  }

  for (const profile of BUILTIN_RANKING_PROFILES) {
    items.push({
      id: `disc:scan_ranking:${profile.id}`,
      sourceAdapter: 'scanner_ranking_profiles',
      surfaceType: 'catalog_capability',
      moduleId: 'scanner',
      name: `Ranking Profile: ${profile.name}`,
      sourceFilePaths: ['src/engine/scanner/templates.ts'],
      description: profile.description,
      handlerOrToolName: 'run_market_scanner',
      ...mapProps(['scanner.ranking_and_filters']),
      isSupported: true,
    });
  }

  // 12. Chart Settings Controls (45) + Global Settings Tabs (7)
  for (const setting of CHART_SETTINGS_INDEX) {
    items.push({
      id: `disc:chart_setting:${setting.id}`,
      sourceAdapter: 'chart_settings_index',
      surfaceType: 'settings_section',
      moduleId: 'settings',
      name: `Chart Setting: ${setting.label}`,
      sourceFilePaths: ['src/components/settings/chartSettingsIndex.ts'],
      description: `${setting.categoryLabel} — ${setting.desc}`,
      ...mapProps(['settings.chart_settings_panel']),
      isSupported: true,
    });
  }

  const globalSettingsTabs = [
    'general',
    'appearance',
    'behaviour',
    'data',
    'notifications',
    'interface',
    'shortcuts',
  ];
  for (const tabId of globalSettingsTabs) {
    items.push({
      id: `disc:settings_tab:${tabId}`,
      sourceAdapter: 'settings_modal_tabs',
      surfaceType: 'tab',
      moduleId: 'settings',
      name: `Settings Tab: ${tabId}`,
      sourceFilePaths: ['src/components/SettingsModal.tsx'],
      description: `Global terminal settings tab "${tabId}".`,
      ...mapProps(['settings.global_modal_tabs']),
      isSupported: true,
    });
  }

  // 13. Keyboard Shortcuts (23)
  for (const sc of DEFAULT_SHORTCUTS) {
    const isDrawingEdit =
      sc.id === 'undo' ||
      sc.id === 'redo' ||
      sc.id === 'copy_drawing' ||
      sc.id === 'paste_drawing' ||
      sc.id === 'delete_drawing';
    items.push({
      id: `disc:shortcut:${sc.id}`,
      sourceAdapter: 'keyboard_shortcuts_catalog',
      surfaceType: 'control',
      moduleId: isDrawingEdit ? 'drawings' : 'settings',
      name: `Shortcut: ${sc.label}`,
      sourceFilePaths: ['src/engine/shortcuts.ts'],
      description: `${sc.category} keyboard shortcut (${sc.defaultKey}).`,
      ...mapProps(
        isDrawingEdit
          ? ['settings.keyboard_shortcuts', 'drawings.undo_redo_and_clipboard']
          : ['settings.keyboard_shortcuts']
      ),
      isSupported: true,
    });
  }

  // 14. Knowledge Domains (10)
  for (const dom of KNOWLEDGE_DOMAINS) {
    items.push({
      id: `disc:knowledge_domain:${dom.id}`,
      sourceAdapter: 'knowledge_domains',
      surfaceType: 'catalog_capability',
      moduleId: 'knowledge_centre',
      name: `Knowledge Domain ${dom.code}: ${dom.label}`,
      sourceFilePaths: ['src/engine/knowledge/sources.ts'],
      description: dom.description,
      handlerOrToolName: 'query_knowledge_centre',
      ...mapProps(['knowledge.centre_and_domains']),
      isSupported: true,
    });
  }

  // 15. Replay Speed Presets (6)
  for (const opt of REPLAY_SPEED_OPTIONS) {
    items.push({
      id: `disc:replay_speed:${opt.intervalMs}`,
      sourceAdapter: 'replay_speed_options',
      surfaceType: 'control',
      moduleId: 'replay',
      name: `Replay Speed Preset: ${opt.label}`,
      sourceFilePaths: ['src/engine/replay/types.ts'],
      description: `Discrete replay cadence ${opt.intervalMs}ms (${opt.label}).`,
      handlerOrToolName: 'control_replay',
      ...mapProps(['replay.set_speed']),
      isSupported: true,
    });
  }

  // 16. Platform Integrations (Google Drive OAuth vs FutureBrokerRegistry unsupported boundary)
  items.push({
    id: 'disc:integration:google_drive_audit',
    sourceAdapter: 'platform_integrations',
    surfaceType: 'integration',
    moduleId: 'integrations',
    name: 'Integration: Google Drive Audit & OAuth',
    sourceFilePaths: ['src/components/GoogleDriveAuditModal.tsx', 'src/engine/googleDriveAuth.ts'],
    description: 'User-initiated browser OAuth verification & Drive workspace audit export.',
    ...mapProps(['integrations.google_drive_audit']),
    isSupported: true,
  });

  const activeBrokers = brokerRegistry.listReadiness();
  items.push({
    id: 'disc:integration:broker_connectors',
    sourceAdapter: 'platform_integrations',
    surfaceType: 'integration',
    moduleId: 'integrations',
    name: 'Integration: Live Brokerage Execution & Connectors',
    sourceFilePaths: ['src/engine/broker/registry.ts'],
    description: `Live broker execution registry (${activeBrokers.length} connected brokers).`,
    ...mapProps(['integrations.broker_connectors']),
    isSupported: activeBrokers.length > 0,
  });

  return items;
}
