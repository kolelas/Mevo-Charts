import React, { useMemo, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import {
  exportAlertsArchiveJson,
  formatAlertTargetSummary,
  formatConditionTree,
  parseAlertsArchiveJson,
  type AlertPriority,
  type AlertStatus,
  type AlertTriggerEvent,
  type InstitutionalAlert,
} from '../../engine/alerts';
import { fmtPx } from '../../engine/marketData';
import type { MarketType, Timeframe } from '../../types/mevo';

interface AlertWorkspaceProps {
  alerts: InstitutionalAlert[];
  history: AlertTriggerEvent[];
  storageError?: string | null;
  onCreateAlert: () => void;
  onEditAlert: (alert: InstitutionalAlert) => void;
  onDeleteAlerts: (ids: string[]) => void;
  onBulkSetStatus: (ids: string[], status: AlertStatus) => void;
  onImportAlerts: (incoming: InstitutionalAlert[], mode: 'merge' | 'overwrite') => void;
  onClearHistory: () => void;
  onJumpToTarget: (symbol: string, marketType: MarketType, timeframe: Timeframe) => void;
  onOpenNotificationPrefs?: () => void;
  onToast: (msg: string) => void;
}

const PRIO_ORDER: Record<AlertPriority, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export const AlertWorkspace: React.FC<AlertWorkspaceProps> = ({
  alerts,
  history,
  storageError,
  onCreateAlert,
  onEditAlert,
  onDeleteAlerts,
  onBulkSetStatus,
  onImportAlerts,
  onClearHistory,
  onJumpToTarget,
  onOpenNotificationPrefs,
  onToast,
}) => {
  const [viewFilter, setViewFilter] = useState<'all' | 'active' | 'triggered' | 'paused' | 'expired' | 'history'>('all');
  const [search, setSearch] = useState('');
  const [prioFilter, setPrioFilter] = useState<AlertPriority | 'all'>('all');
  const [sortBy, setSortBy] = useState<'updated' | 'triggered' | 'symbol' | 'priority'>('updated');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    alerts: InstitutionalAlert[];
    rejectedCount: number;
    warnings: string[];
  } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    let active = 0;
    let triggered = 0;
    let paused = 0;
    let expired = 0;
    for (const a of alerts) {
      if (a.status === 'active') active++;
      else if (a.status === 'triggered') triggered++;
      else if (a.status === 'paused') paused++;
      else if (a.status === 'expired') expired++;
    }
    return { all: alerts.length, active, triggered, paused, expired, history: history.length };
  }, [alerts, history]);

  const filteredAlerts = useMemo(() => {
    if (viewFilter === 'history') return [];
    const q = search.trim().toLowerCase();
    const list = alerts.filter((a) => {
      if (viewFilter !== 'all' && a.status !== viewFilter) return false;
      if (prioFilter !== 'all' && a.priority !== prioFilter) return false;
      if (q) {
        const hay = `${a.name} ${a.target.symbol} ${a.note} ${formatConditionTree(a.rootGroup)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'symbol') return a.target.symbol.localeCompare(b.target.symbol);
      if (sortBy === 'priority') return PRIO_ORDER[b.priority] - PRIO_ORDER[a.priority];
      if (sortBy === 'triggered') return (b.lastTriggeredAtMs || 0) - (a.lastTriggeredAtMs || 0);
      return b.updatedAtMs - a.updatedAtMs;
    });
    return list;
  }, [alerts, viewFilter, search, prioFilter, sortBy]);

  const filteredHistory = useMemo(() => {
    if (viewFilter !== 'history') return [];
    const q = search.trim().toLowerCase();
    return history.filter((h) => {
      if (prioFilter !== 'all' && h.priority !== prioFilter) return false;
      if (q && !`${h.symbol} ${h.alertName} ${h.summary} ${h.note}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [history, viewFilter, search, prioFilter]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    const visibleIds = filteredAlerts.map((a) => a.id);
    if (visibleIds.every((id) => selectedIds.includes(id))) {
      setSelectedIds([]);
    } else {
      setSelectedIds(visibleIds);
    }
  };

  const handleExportJson = () => {
    const json = exportAlertsArchiveJson(alerts, history.length);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mevo-alerts-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast(`Exported ${alerts.length} alerts archive JSON`);
  };

  const handleFilePicked = (file: File) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = String(ev.target?.result || '');
      const parsed = parseAlertsArchiveJson(text);
      if (!parsed.ok) {
        onToast(`Alert import failed: ${parsed.error}`);
        return;
      }
      setPendingImport({
        alerts: parsed.alerts,
        rejectedCount: parsed.rejectedCount,
        warnings: parsed.warnings,
      });
    };
    reader.readAsText(file);
  };

  const statusBadgeStyle = (s: AlertStatus) => {
    if (s === 'triggered') return { color: 'var(--bull)', background: 'var(--bull-soft)' };
    if (s === 'active') return { color: 'var(--brass-bright)', background: 'var(--brass-soft)' };
    if (s === 'expired') return { color: 'var(--warn)', background: 'rgba(226,168,86,0.16)' };
    return undefined;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, height: '100%' }}>
      {/* Top Toolbar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          {(
            [
              ['all', `All (${counts.all})`],
              ['active', `Active (${counts.active})`],
              ['triggered', `Triggered (${counts.triggered})`],
              ['paused', `Paused (${counts.paused})`],
              ['expired', `Expired (${counts.expired})`],
              ['history', `Trigger Log (${counts.history})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={viewFilter === id ? 'active' : ''}
              onClick={() => setViewFilter(id)}
              style={{ fontSize: 11.5, padding: '4px 8px' }}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search symbol / rule..."
            style={{ width: 156, fontSize: 12, padding: '4px 8px' }}
          />
          <select
            value={prioFilter}
            onChange={(e) => setPrioFilter(e.target.value as AlertPriority | 'all')}
            style={{ fontSize: 12, padding: '4px 8px' }}
          >
            <option value="all">All Prio</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          {viewFilter !== 'history' && (
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'updated' | 'triggered' | 'symbol' | 'priority')}
              style={{ fontSize: 12, padding: '4px 8px' }}
            >
              <option value="updated">Sort: Updated</option>
              <option value="triggered">Sort: Triggered</option>
              <option value="symbol">Sort: Symbol</option>
              <option value="priority">Sort: Priority</option>
            </select>
          )}
          <button type="button" onClick={handleExportJson} style={{ fontSize: 11.5, padding: '4px 8px' }}>
            Export JSON
          </button>
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            style={{ fontSize: 11.5, padding: '4px 8px' }}
          >
            Import JSON
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFilePicked(f);
              e.target.value = '';
            }}
          />
          {onOpenNotificationPrefs && (
            <button
              type="button"
              onClick={onOpenNotificationPrefs}
              title="Notification & Alert Delivery Preferences (Global)"
              aria-label="Notification and Alert Preferences"
              style={{ fontSize: 11.5, padding: '4px 8px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <Settings size={12} /> Prefs
            </button>
          )}
          <button
            type="button"
            onClick={onCreateAlert}
            style={{ fontSize: 12, padding: '4px 12px', color: 'var(--brass-bright)', background: 'rgba(226,168,86,0.14)' }}
          >
            + New Alert Rule
          </button>
        </div>
      </div>

      {/* Storage warning if any */}
      {storageError && (
        <div
          style={{
            padding: '4px 8px',
            borderRadius: 4,
            background: 'rgba(226,168,86,0.14)',
            border: 'none',
            boxShadow: 'var(--glass-specular-soft)',
            color: '#FDE68A',
            fontSize: 12,
          }}
        >
          ⚠ {storageError}
        </div>
      )}

      {/* Import Merge vs Overwrite Protection Prompt */}
      {pendingImport && (
        <div
          style={{
            padding: '8px 12px',
            borderRadius: 4,
            background: 'rgba(37,99,235,0.14)',
            border: 'none',
            boxShadow: 'var(--glass-specular-soft)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
            fontSize: 12,
          }}
        >
          <div>
            <strong>Import Ready:</strong> {pendingImport.alerts.length} valid alert(s)
            {pendingImport.rejectedCount > 0 ? ` (${pendingImport.rejectedCount} invalid skipped)` : ''}. Choose merge or overwrite:
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={() => {
                onImportAlerts(pendingImport.alerts, 'merge');
                onToast(`Merged ${pendingImport.alerts.length} alert(s)`);
                setPendingImport(null);
              }}
              style={{ fontSize: 11.5, color: 'var(--bull)' }}
            >
              Merge into Existing
            </button>
            <button
              type="button"
              onClick={() => {
                onImportAlerts(pendingImport.alerts, 'overwrite');
                onToast(`Replaced workspace alerts with ${pendingImport.alerts.length} imported alert(s)`);
                setPendingImport(null);
              }}
              style={{ fontSize: 11.5, color: 'var(--warn)' }}
            >
              Overwrite All
            </button>
            <button type="button" onClick={() => setPendingImport(null)} style={{ fontSize: 11.5 }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Bulk action bar when items checked */}
      {viewFilter !== 'history' && selectedIds.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '4px 8px',
            borderRadius: 4,
            background: 'rgba(20, 29, 48, 0.72)',
            border: 'none',
            boxShadow: 'var(--glass-specular-soft)',
            fontSize: 11.5,
          }}
        >
          <span className="mono tabular-nums">{selectedIds.length} selected</span>
          <button
            type="button"
            onClick={() => {
              onBulkSetStatus(selectedIds, 'active');
              setSelectedIds([]);
            }}
            style={{ fontSize: 11.5, color: 'var(--bull)' }}
          >
            Activate / Re-arm
          </button>
          <button
            type="button"
            onClick={() => {
              onBulkSetStatus(selectedIds, 'paused');
              setSelectedIds([]);
            }}
            style={{ fontSize: 11.5 }}
          >
            Pause
          </button>
          <button
            type="button"
            onClick={() => {
              onDeleteAlerts(selectedIds);
              setSelectedIds([]);
            }}
            style={{ fontSize: 11.5, color: 'var(--bear)' }}
          >
            Delete Selected
          </button>
          <button type="button" onClick={() => setSelectedIds([])} style={{ fontSize: 11.5, marginLeft: 'auto' }}>
            Clear Selection
          </button>
        </div>
      )}

      {/* Table Area */}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {viewFilter === 'history' ? (
          filteredHistory.length === 0 ? (
            <div className="muted" style={{ padding: '16px 4px', fontSize: 12.5 }}>
              No alert triggers recorded yet. Historical executions log symbol, trigger price, provenance, and condition values here.
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
                <button type="button" onClick={onClearHistory} style={{ fontSize: 11.5, color: 'var(--bear)' }}>
                  Clear Trigger History
                </button>
              </div>
              <table className="dt">
                <thead>
                  <tr>
                    <th>Triggered (UTC)</th>
                    <th>Symbol</th>
                    <th>TF</th>
                    <th className="r">Trigger Price</th>
                    <th>Alert / Conditions</th>
                    <th>Provenance</th>
                    <th className="r">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredHistory.map((h) => (
                    <tr key={h.id}>
                      <td className="muted mono" style={{ fontVariantNumeric: 'tabular-nums' }}>{new Date(h.triggeredAtMs).toISOString().replace('T', ' ').slice(0, 19)}</td>
                      <td>
                        <strong>{h.symbol}</strong>{' '}
                        <span className="muted" style={{ fontSize: 11 }}>{h.marketType.toUpperCase()}</span>
                      </td>
                      <td className="mono">{h.timeframe}</td>
                      <td className="r mono" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {h.triggerPrice != null ? fmtPx(h.triggerPrice, h.symbol) : 'N/A'}
                      </td>
                      <td style={{ fontFamily: 'var(--font-sans)' }}>
                        <strong>{h.alertName}</strong>
                        <div className="muted mono" style={{ fontSize: 11 }}>{h.summary}</div>
                      </td>
                      <td className="mono muted" style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                        {h.provenance}
                        {h.freshnessMs != null ? ` · ${Math.round(h.freshnessMs / 1000)}s` : ''}
                      </td>
                      <td className="r">
                        <button
                          type="button"
                          onClick={() => onJumpToTarget(h.symbol, h.marketType, h.timeframe)}
                          style={{ fontSize: 11.5, color: 'var(--brass-bright)' }}
                        >
                          Chart
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )
        ) : filteredAlerts.length === 0 ? (
          <div className="muted" style={{ padding: '16px 4px', fontSize: 12.5 }}>
            No matching alerts. Click <strong>+ New Alert Rule</strong> or right-click any chart price level to create multi-condition, multi-timeframe, or watchlist alerts.
          </div>
        ) : (
          <table className="dt">
            <thead>
              <tr>
                <th style={{ width: 24 }}>
                  <input
                    type="checkbox"
                    checked={filteredAlerts.length > 0 && filteredAlerts.every((a) => selectedIds.includes(a.id))}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th>Name / Conditions</th>
                <th>Target</th>
                <th>Prio</th>
                <th>Status</th>
                <th>Last Trigger</th>
                <th className="r">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredAlerts.map((a) => {
                const isExpanded = expandedId === a.id;
                const primaryLeaf = a.rootGroup.children[0];
                const primaryTf = primaryLeaf?.kind === 'condition' ? primaryLeaf.timeframe : '1h';
                return (
                  <React.Fragment key={a.id}>
                    <tr>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(a.id)}
                          onChange={() => toggleSelect(a.id)}
                        />
                      </td>
                      <td style={{ fontFamily: 'var(--font-sans)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : a.id)}
                            style={{ padding: '0 4px', fontSize: 11 }}
                          >
                            {isExpanded ? '▾' : '▸'}
                          </button>
                          <strong>{a.name}</strong>
                          {a.dataQualityWarning && (
                            <span
                              className="na-badge"
                              style={{ fontSize: 11, padding: '1px 5px' }}
                              title={a.dataQualityWarning}
                            >
                              WARN
                            </span>
                          )}
                        </div>
                        <div className="muted mono" style={{ fontSize: 11, paddingLeft: 20 }}>
                          {formatConditionTree(a.rootGroup, a.target.symbol)}
                        </div>
                      </td>
                      <td className="mono">
                        {formatAlertTargetSummary(a)}{' '}
                        <span className="muted" style={{ fontSize: 11 }}>
                          {a.target.marketType.toUpperCase()}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {a.priority.toUpperCase()}
                      </td>
                      <td>
                        <span className="na-badge" style={statusBadgeStyle(a.status)}>
                          {a.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="muted mono" style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                        {a.lastTriggeredAtMs
                          ? `${new Date(a.lastTriggeredAtMs).toISOString().slice(11, 19)} (${a.triggerCount}×)`
                          : '—'}
                      </td>
                      <td className="r">
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <button
                            type="button"
                            onClick={() =>
                              onJumpToTarget(a.target.symbol, a.target.marketType, primaryTf)
                            }
                            style={{ padding: '2px 6px', fontSize: 11, color: 'var(--brass-bright)' }}
                            title="Jump chart to alert target"
                          >
                            Chart
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditAlert(a)}
                            style={{ padding: '2px 6px', fontSize: 11 }}
                            title="Edit rule"
                          >
                            Edit
                          </button>
                          {a.status === 'active' ? (
                            <button
                              type="button"
                              onClick={() => onBulkSetStatus([a.id], 'paused')}
                              style={{ padding: '2px 6px', fontSize: 11 }}
                              title="Pause alert"
                            >
                              Pause
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onBulkSetStatus([a.id], 'active')}
                              style={{ padding: '2px 6px', fontSize: 11, color: 'var(--bull)' }}
                              title="Resume / Re-arm alert"
                            >
                              {a.status === 'triggered' || a.status === 'expired' ? 'Re-arm' : 'Resume'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteAlerts([a.id])}
                            style={{ padding: '2px 6px', fontSize: 11, color: 'var(--bear)' }}
                            title="Delete alert"
                          >
                            ✕
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={7} style={{ background: 'rgba(9, 13, 22, 0.72)', padding: '8px 12px', fontSize: 11.5 }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                            <div>
                              <span className="muted">Frequency:</span>{' '}
                              <span className="mono tabular-nums">{a.frequency}</span>
                              {a.frequency === 'cooldown' || a.frequency === 'recurring_rearm'
                                ? ` (${a.cooldownSeconds}s cooldown)`
                                : ''}
                            </div>
                            <div>
                              <span className="muted">Expires:</span>{' '}
                              <span className="mono tabular-nums">
                                {a.expiresAtMs ? new Date(a.expiresAtMs).toISOString().replace('T', ' ').slice(0, 16) : 'Never'}
                              </span>
                            </div>
                            <div>
                              <span className="muted">Channels:</span>{' '}
                              <span className="mono">
                                {[
                                  a.delivery.inApp && 'In-App',
                                  a.delivery.soundChime && 'Sound',
                                  a.delivery.browserDesktop && 'Desktop',
                                ]
                                  .filter(Boolean)
                                  .join(', ') || 'None'}
                              </span>
                            </div>
                            {a.note && (
                              <div>
                                <span className="muted">Note:</span> {a.note}
                              </div>
                            )}
                            {a.lastEvalNote && (
                              <div className="mono" style={{ color: 'var(--bull)' }}>
                                {a.lastEvalNote}
                              </div>
                            )}
                            {a.dataQualityWarning && (
                              <div style={{ color: '#FDE68A' }}>Warning: {a.dataQualityWarning}</div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
