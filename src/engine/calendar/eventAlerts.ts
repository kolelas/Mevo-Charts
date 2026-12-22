// src/engine/calendar/eventAlerts.ts
// MEVO CHARTS — Economic Calendar Event Alert Evaluator & Bridge to Batch 7 Alert Engine
// Strictly informational: Notifications, chimes, and visual alerts. NO auto-trading.

import { CalendarEventAlertConfig, CalendarEvent } from './types';
import { loadCalendarEventAlerts, saveCalendarEventAlerts } from './storage';

export type AlertNotificationCallback = (alert: CalendarEventAlertConfig, event: CalendarEvent, message: string) => void;

class CalendarAlertEngine {
  private alerts: CalendarEventAlertConfig[] = [];
  private listeners: Set<AlertNotificationCallback> = new Set();
  private checkIntervalId: any = null;

  constructor() {
    if (typeof window !== 'undefined') {
      this.alerts = loadCalendarEventAlerts();
      this.startEvaluator();
    }
  }

  public getAlerts(): CalendarEventAlertConfig[] {
    return [...this.alerts];
  }

  public addAlert(config: Omit<CalendarEventAlertConfig, 'id' | 'isTriggered' | 'createdAt'>): CalendarEventAlertConfig {
    const newAlert: CalendarEventAlertConfig = {
      ...config,
      id: `cal_alert_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      isTriggered: false,
      createdAt: Date.now()
    };

    // Remove existing alert for same event if any
    this.alerts = this.alerts.filter(a => a.eventId !== config.eventId);
    this.alerts.push(newAlert);
    saveCalendarEventAlerts(this.alerts);
    return newAlert;
  }

  public removeAlert(id: string): void {
    this.alerts = this.alerts.filter(a => a.id !== id);
    saveCalendarEventAlerts(this.alerts);
  }

  public removeAlertByEventId(eventId: string): void {
    this.alerts = this.alerts.filter(a => a.eventId !== eventId);
    saveCalendarEventAlerts(this.alerts);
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

    // Check every 10 seconds for timely notification
    this.checkIntervalId = setInterval(() => {
      this.evaluateAlerts();
    }, 10000);
  }

  public evaluateAlerts(activeEvents?: CalendarEvent[]): void {
    const now = Date.now();
    let changed = false;

    for (const alert of this.alerts) {
      if (alert.isTriggered) continue;

      const timeUntilEventMs = alert.eventTimestampMs - now;
      const leadTimeMs = alert.leadTimeMinutes * 60 * 1000;

      // Trigger condition: time until event is within lead time window, or event is happening now
      if (timeUntilEventMs <= leadTimeMs && timeUntilEventMs >= -300000) { // within window and not older than 5m
        alert.isTriggered = true;
        alert.triggerTimestampMs = now;
        changed = true;

        const minutesLeft = Math.max(0, Math.round(timeUntilEventMs / 60000));
        const message = minutesLeft > 0
          ? `📅 Economic Release in ${minutesLeft}m: [${alert.country}] ${alert.eventTitle} (${alert.impact.toUpperCase()} Impact)`
          : `⚡ Economic Event Released: [${alert.country}] ${alert.eventTitle}`;

        // Play audio if enabled
        if (alert.soundEnabled) {
          this.playAlertSound(alert.impact === 'high');
        }

        // Show desktop notification if allowed
        if (alert.desktopEnabled && typeof window !== 'undefined' && 'Notification' in window) {
          if (Notification.permission === 'granted') {
            try {
              new Notification('MEVO Macro Alert', {
                body: message,
                icon: '/favicon.ico'
              });
            } catch (e) {
              console.warn('[CalendarAlerts] Desktop notification failed:', e);
            }
          }
        }

        // Notify subscribers (UI notification center, bottom dock, etc.)
        const dummyEvent: CalendarEvent = {
          id: alert.eventId,
          title: alert.eventTitle,
          country: alert.country,
          currency: alert.currency,
          datetime: new Date(alert.eventTimestampMs).toISOString(),
          timestampMs: alert.eventTimestampMs,
          impact: alert.impact,
          category: 'other',
          status: 'upcoming',
          provider: 'CalendarAlert',
          provenance: 'live_verified'
        };

        const matchingEvent = activeEvents?.find(e => e.id === alert.eventId) || dummyEvent;

        this.listeners.forEach(listener => {
          try {
            listener(alert, matchingEvent, message);
          } catch (e) {
            console.error('[CalendarAlerts] Error in listener callback:', e);
          }
        });
      }
    }

    if (changed) {
      saveCalendarEventAlerts(this.alerts);
    }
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
    } catch (e) {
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
