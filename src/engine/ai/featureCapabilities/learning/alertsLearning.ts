/**
 * MEVO CHARTS AI — 53 Alert Conditions, Condition Trees, Notification Centre & Delivery Boundaries Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const ALERTS_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_alerts_and_notifications',
  title: 'Alert Engine Manager, 53 Condition Catalog, Notification Centre & External Delivery Boundary',
  moduleId: 'alerts',
  featureIds: [
    'alerts.builder_and_creation',
    'alerts.price_threshold_conditions',
    'alerts.indicator_conditions',
    'alerts.structure_and_volume_conditions',
    'alerts.lifecycle_and_inspection',
    'alerts.local_notification_centre',
    'alerts.external_delivery_relay',
  ],
  skillIds: ['alerts_monitoring', 'technical_indicator_engineering', 'validation_quality_auditor'],
  learningResourceIds: ['src_mevo_architecture', 'src_mevo_indicators', 'src_nist_ai_rmf'],
  triggerKeywords: [
    'alert',
    'alerts',
    'notify',
    'notification',
    'trigger',
    'webhook',
    'telegram',
    'email alert',
    'condition tree',
    'condition leaf',
    'pause alert',
    'resume alert',
    'delete alert',
    'price crosses',
    'alert builder',
  ],
  summary:
    'Covers all 53 ALERT_CONDITION_CATALOG conditions (price, indicator, structure, volume), nested AND/OR/NOT conditionLeafId preservation, AlertBuilderModal, local NotificationCentre channels (`in_app`, `sound_chime`, `browser_desktop`), and explicit unsupported external relay boundaries (`webhook`, `email`, `telegram`).',
  workflowChecklist: [
    'Call `inspect_alerts` BEFORE modifying, pausing, resuming, or deleting alerts so exact `alertId` and `conditionLeafId` values are verified.',
    'All alert mutations (`create_alert` and `manage_alert`) ALWAYS require explicit user confirmation — never auto-apply alerts silently.',
    'Preserve nested AND/OR/NOT condition trees when editing multi-condition alerts (`conditionLeafId`).',
    'Explicitly disclose that `webhook`, `email`, and `telegram` remote push relays are UNSUPPORTED (`implemented: false`) — alerts notify locally inside the open browser session (`in_app`, `sound_chime`, `browser_desktop`).',
  ],
  parameterGuide: [
    'inspect_alerts(status?, symbol?, conditionQuery?) lists active/paused/triggered/expired/cancelled alerts and all 53 catalog conditions.',
    'manage_alert(operation="create"|"modify"|"pause"|"resume"|"delete", alertId?, conditionLeafId?, conditionId?, symbol?, timeframe?, price?, threshold?).',
  ],
  positiveExamples: [
    {
      prompt: 'Alert me when BTCUSDT closes above 95000 on 1h.',
      expectedOutcome: 'Validates conditionId against ALERT_CONDITION_CATALOG and proposes confirmation-gated create_alert/manage_alert.',
      why: 'Explicit alert request builds validated AlertDefinition without bypassing confirmation.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Send a Telegram or webhook push when ETH breaks 4000.',
      expectedOutcome: 'Refuses remote webhook/Telegram claim cleanly and offers local in-app/sound/desktop alert instead.',
      why: 'External relay providers have implemented=false in DELIVERY_PROVIDERS.',
    },
    {
      prompt: 'Do I have any active BTC alerts right now?',
      expectedOutcome: 'Read-only inspect_alerts call only; create_alert and manage_alert remain suppressed.',
      why: 'Inspection question cannot invoke alert creation.',
    },
  ],
  constraintsAndLimitations: [
    'Evaluated client-side on active browser feeds; closing the browser pauses local alert evaluation.',
    'External webhook, email, and Telegram relays are unimplemented in this build (`isSupported: false`).',
  ],
  compactPromptSnippet:
    'ALERTS (53 conditions): Always inspect_alerts first for alertId/conditionLeafId. create_alert & manage_alert ALWAYS require explicit user confirmation and preserve AND/OR/NOT trees. Only local in_app, sound_chime & browser_desktop notifications work — webhook/email/telegram are UNSUPPORTED.',
};
