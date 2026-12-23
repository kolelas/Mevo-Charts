import { MarketDataAdapter } from '../marketData';
import type { WatchlistRecord } from '../scanner/types';
import {
  collectRequiredSeriesKeysForAlerts,
  evaluateAllAlerts,
} from './evaluator';
import { dispatchAlertNotification } from './notifications';
import { LocalAlertStorageAdapter } from './storage';
import type {
  AlertNotification,
  AlertStorageAdapter,
  AlertTriggerEvent,
  AlertWriteResult,
  InstitutionalAlert,
  NotificationPreferences,
} from './types';

export interface AlertEngineSnapshot {
  alerts: InstitutionalAlert[];
  history: AlertTriggerEvent[];
  notifications: AlertNotification[];
  preferences: NotificationPreferences;
  unreadCount: number;
  lastStorageError: string | null;
}

export class AlertEngineManager {
  private readonly storage: AlertStorageAdapter;
  private state: AlertEngineSnapshot;
  private readonly listeners = new Set<(snap: AlertEngineSnapshot) => void>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEnsurePassMs = 0;

  constructor(storage: AlertStorageAdapter = new LocalAlertStorageAdapter()) {
    this.storage = storage;
    const loaded = storage.loadAll();
    this.state = {
      alerts: loaded.alerts,
      history: loaded.history,
      notifications: loaded.notifications,
      preferences: loaded.preferences,
      unreadCount: loaded.notifications.filter((n) => !n.read && !n.dismissed).length,
      lastStorageError: loaded.warning ?? null,
    };
  }

  getSnapshot(): AlertEngineSnapshot {
    return this.state;
  }

  subscribe(fn: (snap: AlertEngineSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(): void {
    this.listeners.forEach((fn) => { fn(this.state); });
  }

  private updateState(partial: Partial<AlertEngineSnapshot>): void {
    const notifications = partial.notifications ?? this.state.notifications;
    const unreadCount = notifications.filter((n) => !n.read && !n.dismissed).length;
    this.state = {
      ...this.state,
      ...partial,
      unreadCount,
    };
    this.emit();
  }

  private recordWrite(res: AlertWriteResult): void {
    if (!res.ok && res.error) {
      this.updateState({ lastStorageError: res.error });
    } else if (this.state.lastStorageError) {
      this.updateState({ lastStorageError: null });
    }
  }

  upsertAlert(alert: InstitutionalAlert): void {
    const idx = this.state.alerts.findIndex((a) => a.id === alert.id);
    const next =
      idx >= 0
        ? this.state.alerts.map((a, i) => (i === idx ? { ...alert, updatedAtMs: Date.now() } : a))
        : [{ ...alert, updatedAtMs: Date.now() }, ...this.state.alerts];
    this.updateState({ alerts: next });
    this.recordWrite(this.storage.saveAlerts(next));
  }

  deleteAlerts(ids: string[]): void {
    const idSet = new Set(ids);
    const next = this.state.alerts.filter((a) => !idSet.has(a.id));
    this.updateState({ alerts: next });
    this.recordWrite(this.storage.saveAlerts(next));
  }

  bulkSetStatus(ids: string[], status: InstitutionalAlert['status']): void {
    const idSet = new Set(ids);
    const now = Date.now();
    const next = this.state.alerts.map((a) => {
      if (!idSet.has(a.id)) return a;
      const rearming = status === 'active' && (a.status === 'triggered' || a.status === 'expired' || a.status === 'paused');
      return {
        ...a,
        status,
        updatedAtMs: now,
        ...(rearming
          ? {
              maxTriggers:
                a.frequency === 'once' ? (a.triggerCount > 0 ? a.triggerCount + 1 : 1) : a.maxTriggers,
              runtimeState: {},
            }
          : {}),
      };
    });
    this.updateState({ alerts: next });
    this.recordWrite(this.storage.saveAlerts(next));
  }

  importAlerts(incoming: InstitutionalAlert[], mode: 'merge' | 'overwrite'): void {
    let next: InstitutionalAlert[];
    if (mode === 'overwrite') {
      next = incoming.slice();
    } else {
      const existingIds = new Set(this.state.alerts.map((a) => a.id));
      const additions = incoming.filter((a) => !existingIds.has(a.id));
      const overrides = new Map(incoming.map((a) => [a.id, a]));
      next = [
        ...additions,
        ...this.state.alerts.map((a) => overrides.get(a.id) ?? a),
      ];
    }
    this.updateState({ alerts: next });
    this.recordWrite(this.storage.saveAlerts(next));
  }

  markNotificationRead(id: string, read = true): void {
    const next = this.state.notifications.map((n) => (n.id === id ? { ...n, read } : n));
    this.updateState({ notifications: next });
    this.recordWrite(this.storage.saveNotifications(next));
  }

  markAllNotificationsRead(): void {
    const next = this.state.notifications.map((n) => ({ ...n, read: true }));
    this.updateState({ notifications: next });
    this.recordWrite(this.storage.saveNotifications(next));
  }

  dismissNotification(id: string): void {
    const next = this.state.notifications.map((n) => (n.id === id ? { ...n, dismissed: true, read: true } : n));
    this.updateState({ notifications: next });
    this.recordWrite(this.storage.saveNotifications(next));
  }

  clearNotifications(): void {
    this.updateState({ notifications: [] });
    this.recordWrite(this.storage.saveNotifications([]));
  }

  clearHistory(): void {
    this.updateState({ history: [] });
    this.recordWrite(this.storage.saveHistory([]));
  }

  updatePreferences(prefs: NotificationPreferences): void {
    this.updateState({ preferences: prefs });
    this.recordWrite(this.storage.savePreferences(prefs));
  }

  /**
   * Ensures historical series are fetched in the background for active alerts targeting
   * symbols/timeframes not currently displayed on the chart canvas.
   */
  preloadSeriesForActiveAlerts(adapter: MarketDataAdapter, watchlists: WatchlistRecord[]): void {
    if (adapter.mode === 'disconnected' || adapter.mode === 'synthetic') return;
    const now = Date.now();
    if (now - this.lastEnsurePassMs < 4_000) return;
    this.lastEnsurePassMs = now;

    const specs = collectRequiredSeriesKeysForAlerts(this.state.alerts, watchlists).slice(0, 24);
    for (const sp of specs) {
      const effMkt = adapter.getEffectiveMarket(sp.marketType);
      if (effMkt === 'synthetic' || effMkt === 'csv') continue;
      // Validate symbol exists cleanly in known catalog if catalog loaded; prevent silent substitution
      const meta = adapter.resolveSymbolMeta(sp.symbol, effMkt);
      if (meta && meta.symbol.toUpperCase() !== sp.symbol.toUpperCase()) continue;
      void adapter.ensureSeriesLoaded({
        symbol: sp.symbol,
        tf: sp.tf,
        marketType: effMkt,
        includeArchive: false,
      });
    }
  }

  scheduleEvaluation(params: {
    adapter: MarketDataAdapter;
    watchlists: WatchlistRecord[];
    onTriggerToast?: (event: AlertTriggerEvent) => void;
    immediate?: boolean;
  }): void {
    if (params.immediate) {
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      this.runEvaluationPass(params.adapter, params.watchlists, params.onTriggerToast);
      return;
    }
    if (this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.runEvaluationPass(params.adapter, params.watchlists, params.onTriggerToast);
    }, 180);
  }

  runEvaluationPass(
    adapter: MarketDataAdapter,
    watchlists: WatchlistRecord[],
    onTriggerToast?: (event: AlertTriggerEvent) => void
  ): AlertTriggerEvent[] {
    if (!this.state.alerts.some((a) => a.status === 'active')) return [];
    this.preloadSeriesForActiveAlerts(adapter, watchlists);

    const res = evaluateAllAlerts({
      alerts: this.state.alerts,
      watchlists,
      adapter,
    });

    if (!res.changed && res.newEvents.length === 0) return [];

    let nextHistory = this.state.history;
    let nextNotifications = this.state.notifications;

    if (res.newEvents.length > 0) {
      nextHistory = [...res.newEvents, ...this.state.history].slice(0, 300);
      const alertMap = new Map(res.updatedAlerts.map((a) => [a.id, a]));
      const createdNotifs: AlertNotification[] = [];

      for (const evt of res.newEvents) {
        const alertObj = alertMap.get(evt.alertId);
        if (!alertObj) continue;
        const notif = dispatchAlertNotification({
          event: evt,
          alert: alertObj,
          prefs: this.state.preferences,
          recentNotifications: [...createdNotifs, ...nextNotifications],
        });
        if (notif.channelsDelivered.includes('in_app') || notif.channelsAttempted.length > 0) {
          createdNotifs.push(notif);
        }
        onTriggerToast?.(evt);
      }

      if (createdNotifs.length > 0) {
        nextNotifications = [...createdNotifs, ...this.state.notifications].slice(0, 200);
      }
    }

    this.updateState({
      alerts: res.updatedAlerts,
      history: nextHistory,
      notifications: nextNotifications,
    });

    this.recordWrite(this.storage.saveAlerts(res.updatedAlerts));
    if (res.newEvents.length > 0) {
      this.recordWrite(this.storage.saveHistory(nextHistory));
      this.recordWrite(this.storage.saveNotifications(nextNotifications));
    }

    return res.newEvents;
  }

  recordExternalNotification(params: {
    title: string;
    summary: string;
    priority?: 'low' | 'medium' | 'high' | 'critical';
    symbol?: string;
  }): void {
    const nowMs = Date.now();
    const rand = Math.random().toString(36).slice(2, 7);
    const notif: AlertNotification = {
      id: `notif_cal_${nowMs}_${rand}`,
      eventId: `cal_${nowMs}_${rand}`,
      alertId: 'calendar_alert',
      title: params.title,
      body: params.summary,
      symbol: params.symbol || 'MACRO',
      marketType: 'spot',
      timeframe: '1h',
      triggerPrice: null,
      priority: params.priority || 'high',
      createdAtMs: nowMs,
      channelsAttempted: ['in_app'],
      channelsDelivered: ['in_app'],
      read: false,
      dismissed: false,
    };

    const nextNotifications = [notif, ...this.state.notifications].slice(0, 200);
    this.updateState({ notifications: nextNotifications });
    this.recordWrite(this.storage.saveNotifications(nextNotifications));
  }

  dispose(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }
}
