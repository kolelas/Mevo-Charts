import { fmtPx } from '../marketData';
import { getPriorityRank } from './evaluator';
import type {
  AlertNotification,
  AlertPriority,
  AlertTriggerEvent,
  DeliveryChannelId,
  InstitutionalAlert,
  NotificationPreferences,
} from './types';

let sharedAudioCtx: AudioContext | null = null;

function playPriorityChime(priority: AlertPriority, volume: number): boolean {
  if (typeof window === 'undefined') return false;
  const AudioCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return false;
  try {
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtor();
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    const now = sharedAudioCtx.currentTime;
    const gain = sharedAudioCtx.createGain();
    const vol = Math.max(0.02, Math.min(0.8, volume));
    gain.gain.setValueAtTime(vol * 0.25, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (priority === 'critical' ? 0.55 : 0.32));
    gain.connect(sharedAudioCtx.destination);

    const freqs =
      priority === 'critical'
        ? [880, 1174.66, 1318.51]
        : priority === 'high'
          ? [783.99, 1046.5]
          : priority === 'medium'
            ? [659.25, 880]
            : [523.25];

    freqs.forEach((f, idx) => {
      if (!sharedAudioCtx) return;
      const osc = sharedAudioCtx.createOscillator();
      osc.type = priority === 'critical' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.08);
      osc.connect(gain);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.16);
    });
    return true;
  } catch {
    return false;
  }
}

export function isWithinQuietHours(prefs: NotificationPreferences, nowMs = Date.now()): boolean {
  if (!prefs.quietHoursEnabled) return false;
  const hour = new Date(nowMs).getUTCHours();
  const start = ((prefs.quietStartHourUtc % 24) + 24) % 24;
  const end = ((prefs.quietEndHourUtc % 24) + 24) % 24;
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

/**
 * Explicitly user-triggered only; never invoked automatically on app launch.
 */
export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function playTestAlertChime(volume = 0.45): boolean {
  return playPriorityChime('high', volume);
}

export function dispatchAlertNotification(params: {
  event: AlertTriggerEvent;
  alert: InstitutionalAlert;
  prefs: NotificationPreferences;
  recentNotifications: AlertNotification[];
}): AlertNotification {
  const { event, alert, prefs, recentNotifications } = params;

  const pxStr = event.triggerPrice != null ? fmtPx(event.triggerPrice, event.symbol) : 'N/A';
  const synthTag = event.isSyntheticData ? ' [SYNTHETIC DEMO]' : '';
  const title = `${event.symbol} (${event.timeframe}) · ${alert.name}${synthTag}`;
  const body = `${event.summary} | Price: ${pxStr}${event.note ? ` · ${event.note}` : ''}`;

  const attempted: DeliveryChannelId[] = [];
  const delivered: DeliveryChannelId[] = [];
  const blockedReasons: string[] = [];

  const belowMinPriority = getPriorityRank(event.priority) < getPriorityRank(prefs.minPriority);
  const quietActive =
    isWithinQuietHours(prefs, event.triggeredAtMs) &&
    !(prefs.allowCriticalInQuietHours && event.priority === 'critical');

  // Deduplicate identical event notification
  const dup = recentNotifications.find(
    (n) =>
      n.alertId === alert.id &&
      n.symbol === event.symbol &&
      Math.abs(n.createdAtMs - event.triggeredAtMs) < 3_000
  );

  if (alert.delivery.inApp && prefs.inAppEnabled && !dup) {
    attempted.push('in_app');
    delivered.push('in_app');
  }

  if (belowMinPriority) {
    blockedReasons.push(`Sound/Desktop muted below min priority (${prefs.minPriority}).`);
  } else if (quietActive) {
    blockedReasons.push('Quiet Hours active (UTC) — audio/desktop delivery suppressed.');
  } else if (!dup) {
    if (alert.delivery.soundChime && prefs.soundEnabled) {
      attempted.push('sound_chime');
      if (playPriorityChime(event.priority, prefs.soundVolume)) {
        delivered.push('sound_chime');
      } else {
        blockedReasons.push('WebAudio blocked until user gesture.');
      }
    }

    if (alert.delivery.browserDesktop && prefs.desktopEnabled) {
      attempted.push('browser_desktop');
      const perm = getBrowserNotificationPermission();
      if (perm === 'granted') {
        try {
          new Notification(title, {
            body,
            tag: `mevo-alert-${alert.id}-${event.symbol}`,
          });
          delivered.push('browser_desktop');
        } catch {
          blockedReasons.push('Browser Notification constructor failed.');
        }
      } else {
        blockedReasons.push(`Desktop permission is "${perm}".`);
      }
    }
  }

  // Honest recording of unconfigured external backend channels
  if (alert.delivery.webhook) {
    attempted.push('webhook');
    blockedReasons.push('Webhook dispatch requires backend relay configuration.');
  }
  if (alert.delivery.email) {
    attempted.push('email');
    blockedReasons.push('Email dispatch requires backend SMTP configuration.');
  }
  if (alert.delivery.telegram) {
    attempted.push('telegram');
    blockedReasons.push('Telegram bot dispatch requires backend token configuration.');
  }

  return {
    id: `notif_${event.triggeredAtMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    eventId: event.id,
    alertId: alert.id,
    title,
    body,
    symbol: event.symbol,
    marketType: event.marketType,
    timeframe: event.timeframe,
    triggerPrice: event.triggerPrice,
    priority: event.priority,
    createdAtMs: event.triggeredAtMs,
    read: false,
    dismissed: false,
    channelsAttempted: attempted,
    channelsDelivered: delivered,
    ...(blockedReasons.length ? { channelsBlockedReason: blockedReasons.join(' ') } : {}),
  };
}
