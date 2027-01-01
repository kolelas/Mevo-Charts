/**
 * MEVO CHARTS AI — Real Codebase Feature Discovery Adapters
 *
 * Scans live authoritative MEVO catalogs, module metadata, docking registry,
 * settings index, AI tool schemas, and verified UI surface manifests so feature
 * discovery is grounded in real code rather than guessed marketing lists.
 */

import { ALERT_CONDITION_CATALOG } from '../../alerts/catalog.ts';
import { CHART_SETTINGS_INDEX } from '../../../components/settings/chartSettingsIndex.ts';
import { CHART_TYPE_DOCS } from '../../chartTypes.ts';
import { DOCKABLE_MODULE_META } from '../../docking/dockingManager.ts';
import { DRAWING_TOOL_CATALOG } from '../../drawings/catalog.ts';
import { IND_CATALOG } from '../../../engine/indicators.ts';
import { KNOWLEDGE_DOMAINS } from '../../knowledge/sources.ts';
import { REPLAY_SPEED_OPTIONS } from '../../replay/types.ts';
import { BUILTIN_SCAN_TEMPLATES } from '../../scanner/templates.ts';
import {
  MEVO_CHART_TOOLS,
  MEVO_CLARIFICATION_TOOLS,
  VALID_MODULE_ENUM,
} from '../../../../server/aiTools.ts';
import type { FeatureCapabilityDefinition, FeatureDiscoveryItem } from './types.ts';

/**
 * Verified source files actually present in this repository and cross-checked
 * during discovery & validation.
 */
export const VERIFIED_SOURCE_FILE_MANIFEST: readonly string[] = [
  'src/App.tsx',
  'src/engine/chartRenderer.ts',
  'src/engine/chartTypes.ts',
  'src/engine/indicators.ts',
  'src/engine/storage.ts',
  'src/engine/templates.ts',
  'src/engine/drawings/catalog.ts',
  'src/engine/drawings/geometry.ts',
  'src/engine/drawings/renderer.ts',
  'src/engine/alerts/catalog.ts',
  'src/engine/alerts/manager.ts',
  'src/engine/alerts/validator.ts',
  'src/engine/scanner/scannerEngine.ts',
  'src/engine/scanner/templates.ts',
  'src/engine/journal/storage.ts',
  'src/engine/journal/calculations.ts',
  'src/engine/calendar/manager.ts',
  'src/engine/fundamentals/providers.ts',
  'src/engine/intelligence/researchPackages.ts',
  'src/engine/knowledge/sources.ts',
  'src/engine/knowledge/domains/terminalArchitecture.ts',
  'src/engine/quant/backtest.ts',
  'src/engine/quant/agents.ts',
  'src/engine/docking/dockingManager.ts',
  'src/engine/replay/types.ts',
  'src/engine/replay/engine.ts',
  'src/engine/replay/storage.ts',
  'src/engine/replay/index.ts',
  'src/engine/mevoscript/',
  'src/engine/ai/skills/replaySkill.ts',
  'src/engine/ai/skills/readiness.ts',
  'src/engine/ai/terminalToolExecutor.ts',
  'src/engine/ai/actionExecutor.ts',
  'src/engine/ai/iterativeOrchestrator.ts',
  'src/components/replay/ReplayControlBar.tsx',
  'src/components/replay/ReplaySessionsModal.tsx',
  'src/components/SettingsModal.tsx',
  'src/components/settings/ChartSettingsPanel.tsx',
  'src/components/settings/chartSettingsIndex.ts',
  'src/components/IndicatorModal.tsx',
  'src/components/ScriptStudioModal.tsx',
  'src/components/quant/QuantLabModal.tsx',
  'src/components/scanner/MarketScannerModal.tsx',
  'src/components/fundamentals/FundamentalModal.tsx',
  'src/components/journal/JournalWorkspaceModal.tsx',
  'src/components/alerts/AlertBuilderModal.tsx',
  'src/components/alerts/NotificationCentre.tsx',
  'src/components/knowledge/KnowledgeCentreModal.tsx',
  'src/components/intelligence/IntelligenceHubModal.tsx',
  'src/components/calendar/CalendarWorkspace.tsx',
  'src/components/MevoAiDrawer.tsx',
  'server/aiTools.ts',
  'server/aiChatHandler.ts',
  'server/aiSemanticInterpreter.ts',
] as const;

const MODULE_MAP_BY_ENUM: Readonly<Record<string, string>> = {
  indicators: 'terminal.indicators_library',
  alerts: 'terminal.alerts_monitoring',
  scanner: 'terminal.market_scanner',
  journal: 'terminal.trading_journal',
  calendar: 'terminal.calendar_fundamentals',
  fundamentals: 'terminal.calendar_fundamentals',
  script_studio: 'terminal.script_studio',
  quant_lab: 'terminal.quant_lab',
  workspace: 'terminal.workspace_settings',
  settings: 'terminal.workspace_settings',
  replay: 'replay.activate_ui',
};

export function discoverTerminalFeatures(
  registeredFeatures: readonly FeatureCapabilityDefinition[] = []
): FeatureDiscoveryItem[] {
  const featureById = new Set(registeredFeatures.map((f) => f.id));
  const featureByTool = new Map<string, string>();
  for (const f of registeredFeatures) {
    if (f.handlerOrToolName && !featureByTool.has(f.handlerOrToolName)) {
      featureByTool.set(f.handlerOrToolName, f.id);
    }
  }

  const items: FeatureDiscoveryItem[] = [];

  // 1. Registered Replay subsystem features (mapped 1:1 from authoritative replayFeatures)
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
        isSupported: f.isSupported,
      });
    }
  }

  // 2. Navigation target modules (VALID_MODULE_ENUM)
  for (const modId of VALID_MODULE_ENUM) {
    const candidateId = MODULE_MAP_BY_ENUM[modId];
    items.push({
      id: `disc:module:${modId}`,
      sourceAdapter: 'server_valid_module_enum',
      surfaceType: 'application_module',
      moduleId: modId,
      name: `Module Target: ${modId}`,
      sourceFilePaths: ['server/aiTools.ts', 'src/App.tsx'],
      description: `Navigable MEVO terminal module "${modId}" registered in VALID_MODULE_ENUM.`,
      handlerOrToolName: 'open_module',
      ...(candidateId && featureById.has(candidateId) ? { mappedFeatureId: candidateId } : {}),
      isSupported: true,
    });
  }

  // 3. Dockable UI Modules (DOCKABLE_MODULE_META)
  for (const [dockId, meta] of Object.entries(DOCKABLE_MODULE_META)) {
    const mappedId =
      dockId === 'replay'
        ? 'replay.sessions_open_modal'
        : MODULE_MAP_BY_ENUM[dockId] ?? (dockId === 'rightDock' || dockId === 'bottomDock' ? 'terminal.workspace_settings' : undefined);
    items.push({
      id: `disc:dock:${dockId}`,
      sourceAdapter: 'docking_manager_meta',
      surfaceType: 'panel',
      moduleId: dockId,
      name: `Dockable Surface: ${meta.label}`,
      sourceFilePaths: ['src/engine/docking/dockingManager.ts'],
      description: `Dock/float/popout panel "${meta.label}" (${meta.defaultWidth}x${meta.defaultHeight}).`,
      ...(mappedId && featureById.has(mappedId) ? { mappedFeatureId: mappedId } : {}),
      isSupported: true,
    });
  }

  // 4. Native AI Tool Contracts (MEVO_CHART_TOOLS + MEVO_CLARIFICATION_TOOLS)
  for (const tool of [...MEVO_CHART_TOOLS, ...MEVO_CLARIFICATION_TOOLS]) {
    const mappedId = featureByTool.get(tool.name);
    items.push({
      id: `disc:tool:${tool.name}`,
      sourceAdapter: 'mevo_ai_tool_declarations',
      surfaceType: 'operation',
      moduleId: tool.name.includes('replay') ? 'replay' : 'ai_tools',
      name: `AI Tool: ${tool.name}`,
      sourceFilePaths: ['server/aiTools.ts'],
      description: tool.description,
      handlerOrToolName: tool.name,
      ...(mappedId ? { mappedFeatureId: mappedId } : {}),
      isSupported: true,
    });
  }

  // 5. Indicators Catalog (IND_CATALOG)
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
      isSupported: true,
    });
  }

  // 6. Chart Types (CHART_TYPE_DOCS)
  for (const ct of CHART_TYPE_DOCS) {
    items.push({
      id: `disc:chart_type:${ct.id}`,
      sourceAdapter: 'chart_type_docs',
      surfaceType: 'catalog_capability',
      moduleId: 'chart',
      name: `Chart Type: ${ct.label}`,
      sourceFilePaths: ['src/engine/chartTypes.ts'],
      description: ct.rule,
      handlerOrToolName: 'set_chart',
      isSupported: true,
    });
  }

  // 7. Drawing Tools (DRAWING_TOOL_CATALOG)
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
      isSupported: true,
    });
  }

  // 8. Alert Conditions (ALERT_CONDITION_CATALOG)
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
      isSupported: true,
    });
  }

  // 9. Scanner Built-in Templates (BUILTIN_SCAN_TEMPLATES)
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
      isSupported: true,
    });
  }

  // 10. Chart Settings Controls (CHART_SETTINGS_INDEX)
  for (const setting of CHART_SETTINGS_INDEX) {
    items.push({
      id: `disc:chart_setting:${setting.id}`,
      sourceAdapter: 'chart_settings_index',
      surfaceType: 'settings_section',
      moduleId: 'settings',
      name: `Chart Setting: ${setting.label}`,
      sourceFilePaths: ['src/components/settings/chartSettingsIndex.ts'],
      description: `${setting.categoryLabel} — ${setting.desc}`,
      isSupported: true,
    });
  }

  // 11. Global Settings Modal Tabs
  const globalSettingsTabs = ['general', 'appearance', 'behaviour', 'data', 'notifications', 'interface', 'shortcuts'];
  for (const tabId of globalSettingsTabs) {
    items.push({
      id: `disc:settings_tab:${tabId}`,
      sourceAdapter: 'settings_modal_tabs',
      surfaceType: 'tab',
      moduleId: 'settings',
      name: `Settings Tab: ${tabId}`,
      sourceFilePaths: ['src/components/SettingsModal.tsx'],
      description: `Global terminal settings tab "${tabId}".`,
      isSupported: true,
    });
  }

  // 12. Knowledge Domains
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
      isSupported: true,
    });
  }

  // 13. Replay Speed Presets (verifies replay registry matches actual speed presets)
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
      mappedFeatureId: featureById.has('replay.set_speed') ? 'replay.set_speed' : undefined,
      isSupported: true,
    });
  }

  return items;
}
