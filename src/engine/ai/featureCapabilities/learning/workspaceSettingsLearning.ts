/**
 * MEVO CHARTS AI — Workspace, Layouts, 11 Dockable Panels, Settings & 23 Shortcuts Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const WORKSPACE_SETTINGS_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_workspace_settings_and_shortcuts',
  title: 'Workspaces, Templates, 11 Dockable Modules, 7 Settings Tabs, 45 Chart Settings & 23 Shortcuts',
  moduleId: 'workspace',
  featureIds: [
    'workspace.manager_and_persistence',
    'workspace.layouts_and_templates',
    'workspace.docking_panels',
    'workspace.module_navigation',
    'settings.global_modal_tabs',
    'settings.chart_settings_panel',
    'settings.keyboard_shortcuts',
    'integrations.google_drive_audit',
  ],
  skillIds: ['workspace_settings_docking', 'chart_visualization_rendering', 'validation_quality_auditor'],
  learningResourceIds: ['src_mevo_architecture', 'src_mdn_web_docs'],
  triggerKeywords: [
    'workspace',
    'workspaces',
    'template',
    'templates',
    'dock',
    'docking',
    'floating',
    'popout',
    'settings',
    'chart settings',
    'shortcut',
    'shortcuts',
    'hotkey',
    'open ',
    'panel',
    'google drive',
  ],
  summary:
    'Covers WorkspaceManagerModal (`mevo_workspaces_v1`), ChartGrid layouts/templates, all 11 DOCKABLE_MODULE_META panels (`docked`/`floating`/`popout`), 13 VALID_MODULE_ENUM navigation targets, SettingsModal (7 tabs), ChartSettingsPanel (45 controls), DEFAULT_SHORTCUTS (23 hotkeys), and GoogleDriveAuditModal.',
  workflowChecklist: [
    'Call `inspect_workspace_settings` before proposing workspace switches, template applications, or dock-location moves.',
    'Require explicit user confirmation for all `manage_workspace_settings` operations (`set_dock_location`, `switch_workspace`, `apply_template`).',
    'Route explicit "Open <module/panel/modal>" requests to `open_module` with exact VALID_MODULE_ENUM target; NEVER trigger `open_module` on pure advisory/explanation questions.',
    'Keep granular ChartSettingsPanel sliders, SettingsModal security toggles, shortcut rebinding, and GoogleDriveAuditModal scoped cleanly as UI controls.',
  ],
  parameterGuide: [
    'open_module(module) targets: indicators, alerts, scanner, journal, calendar, fundamentals, script_studio, quant_lab, replay, replay_sessions, workspace, settings, intelligence_hub.',
    'manage_workspace_settings(operation="set_dock_location"|"switch_workspace"|"apply_template", dockModule?, dockLocation?, workspaceId?, templateId?).',
  ],
  positiveExamples: [
    {
      prompt: 'Open the alerts panel.',
      expectedOutcome: 'Routes to open_module(module="alerts") directly via workspace_settings_docking / alerts_monitoring.',
      why: 'Matches explicit UI navigation command without requesting alert mutation.',
    },
    {
      prompt: 'Float the scanner panel.',
      expectedOutcome: 'Inspects dock state and proposes confirmation-gated manage_workspace_settings(operation="set_dock_location", dockModule="scanner", dockLocation="floating").',
      why: 'Validates dockModule against DOCKABLE_MODULE_META under confirmation gate.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Turn on Auto-Apply for AI actions silently.',
      expectedOutcome: 'Refuses silent security policy override — explains Auto-Apply is strictly controlled by the user inside SettingsModal.',
      why: 'AI must never bypass its own confirmation safety controls.',
    },
  ],
  constraintsAndLimitations: [
    'Workspaces, templates, and shortcuts persist locally in browser localStorage unless exported.',
    'Popup blockers may prevent popout windows unless allowed by the browser.',
  ],
  compactPromptSnippet:
    'WORKSPACE & SETTINGS: Inspect via inspect_workspace_settings first. open_module opens all 13 terminal modules safely; manage_workspace_settings (switch_workspace/apply_template/set_dock_location across 11 dock panels) ALWAYS requires confirmation. 7 SettingsModal tabs, 45 ChartSettings, 23 Shortcuts & GoogleDriveAuditModal are UI-controlled.',
};
