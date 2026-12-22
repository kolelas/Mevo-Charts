// src/engine/calendar/eventAlerts.ts
// MEVO CHARTS — Economic Calendar Event Alert Evaluator & Bridge to Batch 7 Alert Engine
// Strictly informational: Notifications, chimes, and visual alerts. NO auto-trading.

import {
  CalendarEventAlertConfig,
  CalendarEvent,
  CalendarFeedHealth,
  DataProvenance
} from './types';
import { loadCalendarEventAlerts, saveCalendarEventAlerts } from './storage';

export type AlertNotificationCallback = (alert: CalendarEventAlertConfig, event: CalendarEvent, message: string) => void;

export interface CalendarAlertContext {
  events: CalendarEvent[];
  feedHealth: CalendarFeedHealth;
}

export type CalendarAlertContextProvider = () => CalendarAlertContext;

export interface CalendarAlertEvaluationResult {
  triggered: string[];
  suppressed: Array<{ alertId: string; eventId: string; reason: string }>;
}

const DEFAULT_UNAVAILABLE_HEALTH: CalendarFeedHealth = {
  status: 'unavailable',
  eventsStatus: null,
  eventsTs: null,
  eventsCached: false,
  eventsCount: 0,
  historicalCount: 0,
  error: 'Calendar feed health has not been verified yet.'
};

function resolveEffectiveProvenance(
  eventProvenance: DataProvenance,
  feedHealth: CalendarFeedHealth
): DataProvenance {
  if (feedHealth.status === 'unavailable' || feedHealth.status === 'historical_only') {
    return eventProvenance === 'historical_verified' ? 'historical_verified' : 'cached_stale';
  }
  if (feedHealth.status === 'cached_stale' && (eventProvenance === 'live_verified' || eventProvenance === 'cached_fresh')) {
    return 'cached_stale';
  }
  if (feedHealth.status === 'cached_fresh' && eventProvenance === 'live_verified') {
    return 'cached_fresh';
  }
  return eventProvenance;
}

export class CalendarAlertEngine {
  private alerts: CalendarEventAlertConfig[] = [];
  private listeners: Set<AlertNotificationCallback> = new Set();
  private checkIntervalId: ReturnType<typeof setInterval> | null = null;
  private contextProvider: CalendarAlertContextProvider | null = null;
  private lastEvents: CalendarEvent[] = [];
  private lastFeedHealth: CalendarFeedHealth = DEFAULT_UNAVAILABLE_HEALTH;
  private readonly persistEnabled: boolean;

  constructor(options?: { autoStart?: boolean; persist?: boolean; initialAlerts?: CalendarEventAlertConfig[] }) {
    this.persistEnabled = options?.persist ?? (typeof window !== 'undefined');
    if (options?.initialAlerts) {
      this.alerts = options.initialAlerts.map(a => ({ ...a }));
    } else if (typeof window !== 'undefined') {
      this.alerts = loadCalendarEventAlerts();
    }
    if ((options?.autoStart ?? (typeof window !== 'undefined')) && typeof window !== 'undefined') {
      this.startEvaluator();
    }
  }

  public setContextProvider(provider: CalendarAlertContextProvider | null): void {
    this.contextProvider = provider;
  }

  public getAlerts(): CalendarEventAlertConfig[] {
    return [...this.alerts];
  }

  private persist(): void {
    if (this.persistEnabled) {
      saveCalendarEventAlerts(this.alerts);
    }
  }

  public addAlert(config: Omit<CalendarEventAlertConfig, 'id' | 'isTriggered' | 'createdAt'>): CalendarEventAlertConfig {
    const newAlert: CalendarEventAlertConfig = {
      ...config,
      id: `cal_alert_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      isTriggered: false,
      suppressedReason: null,
      createdAt: Date.now()
    };

    // Remove existing alert for same event if any
    this.alerts = this.alerts.filter(a => a.eventId !== config.eventId);
    this.alerts.push(newAlert);
    this.persist();
    return newAlert;
  }

  public removeAlert(id: string): void {
    this.alerts = this.alerts.filter(a => a.id !== id);
    this.persist();
  }

  public removeAlertByEventId(eventId: string): void {
    this.alerts = this.alerts.filter(a => a.eventId !== eventId);
    this.persist();
  }

  public hasAlertForEvent(eventId: string): boolean {
    return this.alerts.some(a => a.eventId === eventId);
  }

  public subscribe(cb: AlertNotificationCallback): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private startEvaluator(): void {
    if (typeof window === 'undefined') return;
    if (this.checkIntervalId) clearInterval(this.checkIntervalId);

    // Check every 10 seconds using the latest calendar feed state
    this.checkIntervalId = setInterval(() => {
      this.evaluateAlerts();
    }, 10000);
  }

  public evaluateAlerts(
    activeEvents?: CalendarEvent[],
    feedHealthOverride?: CalendarFeedHealth,
    nowMs?: number
  ): CalendarAlertEvaluationResult {
    const now = nowMs ?? Date.now();
    const ctx = this.contextProvider ? this.contextProvider() : null;
    const events = activeEvents ?? ctx?.events ?? this.lastEvents;
    const feedHealth = feedHealthOverride ?? ctx?.feedHealth ?? this.lastFeedHealth;

    if (activeEvents) {
      this.lastEvents = activeEvents;
    }
    if (feedHealthOverride) {
      this.lastFeedHealth = feedHealthOverride;
    } else if (ctx?.feedHealth) {
      this.lastFeedHealth = ctx.feedHealth;
    }

    let changed = false;
    const triggered: string[] = [];
    const suppressed: Array<{ alertId: string; eventId: string; reason: string }> = [];

    for (const alert of this.alerts) {
      if (alert.isTriggered) continue;

      const matchingEvent = events.find(e => e.id === alert.eventId);
      const effectiveTimestampMs = matchingEvent?.timestampMs ?? alert.eventTimestampMs;
      const timeUntilEventMs = effectiveTimestampMs - now;
      const leadTimeMs = alert.leadTimeMinutes * 60 * 1000;

      // Trigger condition: within lead-time window and not older than 5 minutes
      if (timeUntilEventMs <= leadTimeMs && timeUntilEventMs >= -300000) {
        let suppressionReason: string | null = null;

        if (feedHealth.status === 'unavailable') {
          suppressionReason = 'Suppressed: calendar feed unavailable — event schedule cannot be verified.';
        } else if (feedHealth.status === 'historical_only') {
          suppressionReason = 'Suppressed: only offline historical calendar records are available — live schedule cannot be verified.';
        } else if (!matchingEvent) {
          suppressionReason = 'Suppressed: underlying event record is missing from the latest calendar feed.';
        } else if (matchingEvent.provenance === 'historical_verified') {
          suppressionReason = 'Suppressed: event belongs to the static historical database rather than an active live schedule.';
        } else if (
          matchingEvent.provenance === 'sample_seed' ||
          matchingEvent.provenance === 'unconfigured_api'
        ) {
          suppressionReason = 'Suppressed: event provenance is unverified sample/unconfigured data.';
        } else if (matchingEvent.status === 'cancelled') {
          suppressionReason = 'Suppressed: event was cancelled by the calendar provider.';
        }

        if (suppressionReason) {
          if (alert.suppressedReason !== suppressionReason) {
            alert.suppressedReason = suppressionReason;
            changed = true;
          }
          suppressed.push({
            alertId: alert.id,
            eventId: alert.eventId,
            reason: suppressionReason
          });
          continue;
        }

        const verifiedEvent = matchingEvent!;
        const effectiveProvenance = resolveEffectiveProvenance(verifiedEvent.provenance, feedHealth);
        const eventForNotification: CalendarEvent =
          effectiveProvenance === verifiedEvent.provenance
            ? verifiedEvent
            : { ...verifiedEvent, provenance: effectiveProvenance };

        if (effectiveProvenance === 'live_verified' || effectiveProvenance === 'cached_fresh' || effectiveProvenance === 'cached_stale') {
          alert.lastKnownProvenance = effectiveProvenance;
        }
        alert.isTriggered = true;
        alert.triggerTimestampMs = now;
        alert.lastTriggerProvenance = effectiveProvenance;
        alert.lastTriggerFeedStatus = feedHealth.status;
        alert.suppressedReason = null;
        changed = true;
        triggered.push(alert.id);

        const minutesLeft = Math.max(0, Math.round(timeUntilEventMs / 60000));
        const statusPrefix =
          verifiedEvent.status === 'delayed'
            ? '[DELAYED] '
            : verifiedEvent.status === 'rescheduled'
              ? '[RESCHEDULED] '
              : verifiedEvent.status === 'unverified'
                ? '[UNVERIFIED] '
                : '';
        const provenancePrefix =
          effectiveProvenance === 'cached_stale'
            ? '[STALE CACHE — UNVERIFIED] '
            : effectiveProvenance === 'cached_fresh'
              ? '[CACHED] '
              : '';
        const timingText = minutesLeft > 0
          ? `Economic Release in ${minutesLeft}m: [${verifiedEvent.country}] ${verifiedEvent.title} (${verifiedEvent.impact.toUpperCase()} Impact)`
          : `Economic Event Scheduled Now: [${verifiedEvent.country}] ${verifiedEvent.title}`;
        const message = `${provenancePrefix}${statusPrefix}${timingText}`;

        // Only play chime when the event is verified from a live or fresh-cached feed (not stale cache)
        if (alert.soundEnabled && effectiveProvenance !== 'cached_stale') {
          this.playAlertSound(verifiedEvent.impact === 'high');
        }

        // Show desktop notification if allowed
        if (alert.desktopEnabled && typeof window !== 'undefined' && 'Notification' in window) {
          if (Notification.permission === 'granted') {
            try {
              const title =
                effectiveProvenance === 'cached_stale'
                  ? 'MEVO Macro Alert (Stale Cache)'
                  : effectiveProvenance === 'cached_fresh'
                    ? 'MEVO Macro Alert (Cached)'
                    : 'MEVO Macro Alert';
              new Notification(title, {
                body: message,
                icon: '/favicon.ico'
              });
            } catch (e) {
              console.warn('[CalendarAlerts] Desktop notification failed:', e);
            }
          }
        }

        this.listeners.forEach(listener => {
          try {
            listener(alert, eventForNotification, message);
          } catch (e) {
            console.error('[CalendarAlerts] Error in listener callback:', e);
          }
        });
      }
    }

    if (changed) {
      this.persist();
    }
    return { triggered, suppressed };
  }

  private playAlertSound(isHighImpact: boolean): void {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = isHighImpact ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(isHighImpact ? 880 : 587.33, ctx.currentTime); // A5 or D5
      osc.frequency.exponentialRampToValueAtTime(isHighImpact ? 1174.66 : 880, ctx.currentTime + 0.15);

      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch {
      // Audio autoplay policy might prevent sound until user gestures
    }
  }

  public destroy(): void {
    if (this.checkIntervalId) {
      clearInterval(this.checkIntervalId);
      this.checkIntervalId = null;
    }
    this.listeners.clear();
  }
}

export const calendarAlertEngine = new CalendarAlertEngine();
