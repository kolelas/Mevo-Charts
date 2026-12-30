import React, { useMemo, useState } from 'react';
import {
  DELIVERY_PROVIDERS,
  getBrowserNotificationPermission,
  playTestAlertChime,
  requestBrowserNotificationPermission,
  type AlertNotification,
  type AlertPriority,
  type NotificationPreferences,
} from '../../engine/alerts';
import { fmtPx } from '../../engine/marketData';
import type { MarketType, Timeframe } from '../../types/mevo';

interface NotificationCentreProps {
  open: boolean;
  notifications: AlertNotification[];
  preferences: NotificationPreferences;
  onClose: () => void;
  onMarkRead: (id: string, read?: boolean) => void;
  onMarkAllRead: () => void;
  onDismiss: (id: string) => void;
  onClearAll: () => void;
  onUpdatePreferences: (prefs: NotificationPreferences) => void;
  onJumpToAlertTarget: (symbol: string, marketType: MarketType, timeframe: Timeframe, alertId: string) => void;
}

export const NotificationCentre: React.FC<NotificationCentreProps> = ({
  open,
  notifications,
  preferences,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onDismiss,
  onClearAll,
  onUpdatePreferences,
  onJumpToAlertTarget,
}) => {
  const [tab, setTab] = useState<'feed' | 'prefs' | 'providers'>('feed');
  const [search, setSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [prioFilter, setPrioFilter] = useState<AlertPriority | 'all'>('all');
  const [permState, setPermState] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );

  const visibleNotifs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notifications.filter((n) => {
      if (n.dismissed) return false;
      if (unreadOnly && n.read) return false;
      if (prioFilter !== 'all' && n.priority !== prioFilter) return false;
      if (q && !`${n.symbol} ${n.title} ${n.body}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [notifications, search, unreadOnly, prioFilter]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read && !n.dismissed).length,
    [notifications]
  );

  if (!open) return null;

  const prioColor = (p: AlertPriority) =>
    p === 'critical'
      ? '#EF4444'
      : p === 'high'
        ? '#F59E0B'
        : p === 'medium'
          ? '#60A5FA'
          : '#9AA5B4';

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal"
        style={{
          maxWidth: 640,
          width: '94vw',
          maxHeight: '84vh',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div className="modal-hdr">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h3>Notification Centre</h3>
            <span className="na-badge">{unreadCount} UNREAD</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className={tab === 'feed' ? 'active' : ''}
              onClick={() => setTab('feed')}
              style={{ fontSize: 12 }}
            >
              Alerts ({visibleNotifs.length})
            </button>
            <button
              type="button"
              className={tab === 'prefs' ? 'active' : ''}
              onClick={() => setTab('prefs')}
              style={{ fontSize: 12 }}
            >
              Preferences
            </button>
            <button
              type="button"
              className={tab === 'providers' ? 'active' : ''}
              onClick={() => setTab('providers')}
              style={{ fontSize: 12 }}
            >
              Delivery Channels
            </button>
            <button type="button" onClick={onClose} style={{ marginLeft: 8 }}>
              ✕
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {tab === 'feed' && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by symbol or condition..."
                  style={{ flex: 1, minWidth: 160 }}
                />
                <select
                  value={prioFilter}
                  onChange={(e) => setPrioFilter(e.target.value as AlertPriority | 'all')}
                  style={{ fontSize: 12 }}
                >
                  <option value="all">All Priorities</option>
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' }}>
                  <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
                  <span>Unread</span>
                </label>
                <button type="button" onClick={onMarkAllRead} style={{ fontSize: 11.5 }}>
                  Mark All Read
                </button>
                <button type="button" onClick={onClearAll} style={{ fontSize: 11.5, color: 'var(--bear)' }}>
                  Clear
                </button>
              </div>

              {visibleNotifs.length === 0 ? (
                <div className="muted" style={{ padding: '24px 8px', textAlign: 'center', fontSize: 13 }}>
                  No notifications matching filter. Triggered alerts appear here with full execution context.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {visibleNotifs.map((n) => (
                    <div
                      key={n.id}
                      style={{
                        border: 'none',
                        boxShadow: n.read ? 'var(--glass-specular-soft)' : 'inset 0 1px 0 rgba(96,165,250,0.35)',
                        borderRadius: 5,
                        padding: '8px 12px',
                        background: n.read ? 'rgba(9, 13, 22, 0.5)' : 'rgba(37, 99, 235, 0.08)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <span
                            className="mono"
                            style={{
                              fontSize: 11,
                              fontWeight: 600,
                              padding: '1px 6px',
                              borderRadius: 3,
                              background: 'rgba(255,255,255,0.07)',
                              color: prioColor(n.priority),
                            }}
                          >
                            {n.priority.toUpperCase()}
                          </span>
                          <strong style={{ fontSize: 13 }}>{n.title}</strong>
                        </div>
                        <span className="muted mono" style={{ fontSize: 11, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                          {new Date(n.createdAtMs).toISOString().replace('T', ' ').slice(0, 19)} UTC
                        </span>
                      </div>

                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{n.body}</div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
                        <div className="muted mono" style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                          Delivered: {n.channelsDelivered.join(', ') || 'none'}
                          {n.triggerPrice != null ? ` · Px ${fmtPx(n.triggerPrice, n.symbol)}` : ''}
                          {n.channelsBlockedReason ? ` · Note: ${n.channelsBlockedReason}` : ''}
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            onClick={() => {
                              onMarkRead(n.id, true);
                              onJumpToAlertTarget(n.symbol, n.marketType, n.timeframe, n.alertId);
                              onClose();
                            }}
                            style={{ fontSize: 11.5, color: 'var(--brass-bright)' }}
                          >
                            Jump to Chart
                          </button>
                          <button
                            type="button"
                            onClick={() => onMarkRead(n.id, !n.read)}
                            style={{ fontSize: 11.5 }}
                          >
                            {n.read ? 'Unread' : 'Read'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDismiss(n.id)}
                            style={{ fontSize: 11.5, color: 'var(--bear)' }}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'prefs' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="p-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="mono" style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--brass-bright)' }}>
                  LOCAL NOTIFICATION CHANNELS
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={preferences.inAppEnabled}
                    onChange={(e) => onUpdatePreferences({ ...preferences, inAppEnabled: e.target.checked })}
                  />
                  <span>Enable In-App Alert Banner &amp; Notification Centre Feed</span>
                </label>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={preferences.soundEnabled}
                      onChange={(e) => onUpdatePreferences({ ...preferences, soundEnabled: e.target.checked })}
                    />
                    <span>Play WebAudio Chime on Trigger</span>
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="muted" style={{ fontSize: 11.5 }}>Volume</span>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={preferences.soundVolume}
                      onChange={(e) => onUpdatePreferences({ ...preferences, soundVolume: Number(e.target.value) })}
                      style={{ width: 90 }}
                    />
                    <button
                      type="button"
                      onClick={() => playTestAlertChime(preferences.soundVolume)}
                      style={{ fontSize: 11.5 }}
                    >
                      Test Chime
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={preferences.desktopEnabled}
                      onChange={(e) => onUpdatePreferences({ ...preferences, desktopEnabled: e.target.checked })}
                    />
                    <span>Browser Desktop Notifications (Permission: <strong className="mono">{permState}</strong>)</span>
                  </label>
                  {permState !== 'granted' && permState !== 'unsupported' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await requestBrowserNotificationPermission();
                        setPermState(res);
                        if (res === 'granted') {
                          onUpdatePreferences({ ...preferences, desktopEnabled: true });
                        }
                      }}
                      style={{ fontSize: 11.5, color: 'var(--bull)' }}
                    >
                      Enable Desktop Permission
                    </button>
                  )}
                </div>
              </div>

              <div className="p-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="mono" style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--brass-bright)' }}>
                  QUIET HOURS &amp; PRIORITY FILTERING
                </div>
                <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span>Minimum Priority for Sound &amp; Desktop Delivery</span>
                  <select
                    value={preferences.minPriority}
                    onChange={(e) =>
                      onUpdatePreferences({ ...preferences, minPriority: e.target.value as AlertPriority })
                    }
                  >
                    <option value="low">Low (All)</option>
                    <option value="medium">Medium &amp; Higher</option>
                    <option value="high">High &amp; Critical</option>
                    <option value="critical">Critical Only</option>
                  </select>
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={preferences.quietHoursEnabled}
                    onChange={(e) => onUpdatePreferences({ ...preferences, quietHoursEnabled: e.target.checked })}
                  />
                  <span>Mute Sound &amp; Desktop Popups During UTC Quiet Hours</span>
                </label>

                {preferences.quietHoursEnabled && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', paddingLeft: 20, fontSize: 12 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span className="muted">Start UTC Hour:</span>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={preferences.quietStartHourUtc}
                        onChange={(e) =>
                          onUpdatePreferences({ ...preferences, quietStartHourUtc: Number(e.target.value) })
                        }
                        style={{ width: 56, fontVariantNumeric: 'tabular-nums' }}
                      />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span className="muted">End UTC Hour:</span>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={preferences.quietEndHourUtc}
                        onChange={(e) =>
                          onUpdatePreferences({ ...preferences, quietEndHourUtc: Number(e.target.value) })
                        }
                        style={{ width: 56, fontVariantNumeric: 'tabular-nums' }}
                      />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={preferences.allowCriticalInQuietHours}
                        onChange={(e) =>
                          onUpdatePreferences({ ...preferences, allowCriticalInQuietHours: e.target.checked })
                        }
                      />
                      <span>Allow Critical Alerts in Quiet Hours</span>
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'providers' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {DELIVERY_PROVIDERS.map((p) => (
                <div
                  key={p.id}
                  style={{
                    border: 'none',
                    boxShadow: 'var(--glass-specular-soft)',
                    borderRadius: 5,
                    padding: '10px 12px',
                    background: 'rgba(9, 13, 22, 0.6)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{p.label}</strong>
                    <span
                      className="na-badge"
                      style={
                        p.implemented && p.configured
                          ? { color: 'var(--bull)', background: 'var(--bull-soft)' }
                          : !p.implemented
                            ? { color: 'var(--warn)', background: 'rgba(226,168,86,0.14)' }
                            : undefined
                      }
                    >
                      {p.statusLabel}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 4, lineHeight: 1.45 }}>
                    {p.description}
                  </div>
                  {p.missingRequirements.length > 0 && (
                    <div style={{ marginTop: 4, fontSize: 11.5, color: '#FDE68A' }}>
                      Missing requirements: {p.missingRequirements.join(' · ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
