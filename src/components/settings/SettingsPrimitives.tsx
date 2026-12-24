/**
 * MEVO Charts — Shared Settings UI Primitives
 * Consistent institutional-grade controls for Global Settings, Chart Settings Centre,
 * and module-level configuration panels.
 */

import React from 'react';
import { RotateCcw, Search, X } from 'lucide-react';

export type SettingScope = 'global' | 'workspace' | 'module' | 'chart' | 'object';

const SCOPE_META: Record<SettingScope, { label: string; color: string; bg: string; border: string }> = {
  global: {
    label: 'Global',
    color: '#A5B4FC',
    bg: 'rgba(99, 102, 241, 0.12)',
    border: 'rgba(129, 140, 248, 0.28)',
  },
  workspace: {
    label: 'Workspace',
    color: '#60A5FA',
    bg: 'rgba(59, 130, 246, 0.12)',
    border: 'rgba(96, 165, 250, 0.28)',
  },
  module: {
    label: 'Module',
    color: '#94A3B8',
    bg: 'rgba(148, 163, 184, 0.1)',
    border: 'rgba(148, 163, 184, 0.25)',
  },
  chart: {
    label: 'Chart',
    color: '#C4B5FD',
    bg: 'rgba(139, 92, 246, 0.14)',
    border: 'rgba(167, 139, 250, 0.32)',
  },
  object: {
    label: 'Object',
    color: 'var(--brass-bright)',
    bg: 'rgba(245, 158, 11, 0.1)',
    border: 'rgba(245, 158, 11, 0.28)',
  },
};

export const ScopeBadge: React.FC<{ scope: SettingScope; label?: string }> = ({ scope, label }) => {
  const m = SCOPE_META[scope];
  return (
    <span
      className="mono whitespace-nowrap shrink-0"
      style={{
        fontSize: 9,
        letterSpacing: '0.04em',
        textTransform: 'uppercase',
        padding: '1px 5px',
        borderRadius: 3,
        color: m.color,
        background: m.bg,
        border: `1px solid ${m.border}`,
      }}
    >
      {label || m.label}
    </span>
  );
};

export const SettingsSearchBar: React.FC<{
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
}> = ({ value, onChange, placeholder = 'Search settings…', autoFocus = false }) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      padding: '5px 8px',
      borderRadius: 4,
      background: 'rgba(6, 9, 15, 0.85)',
      border: '1px solid var(--border-strong)',
    }}
  >
    <Search size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      ref={autoFocus ? (el) => { if (el) el.focus(); } : undefined}
      style={{
        flex: 1,
        minWidth: 0,
        border: 'none',
        background: 'transparent',
        padding: 0,
        fontSize: 11,
        color: 'var(--text-primary)',
        outline: 'none',
      }}
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label="Clear search"
        style={{ padding: 1, color: 'var(--text-muted)' }}
      >
        <X size={11} />
      </button>
    )}
  </div>
);

export const SettingsSection: React.FC<{
  title: string;
  subtitle?: string;
  scope?: SettingScope;
  scopeLabel?: string;
  onReset?: () => void;
  resetLabel?: string;
  children: React.ReactNode;
}> = ({ title, subtitle, scope, scopeLabel, onReset, resetLabel = 'Reset', children }) => (
  <div
    style={{
      display: 'flex',
      flexDirection: 'column',
      gap: 2,
      paddingBottom: 10,
      borderBottom: '1px solid var(--border)',
    }}
  >
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        marginBottom: 6,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: 'var(--text-secondary)',
            }}
          >
            {title}
          </span>
          {scope && <ScopeBadge scope={scope} label={scopeLabel} />}
        </div>
        {subtitle && (
          <span style={{ fontSize: 10, color: 'var(--text-muted)', lineHeight: 1.35 }}>
            {subtitle}
          </span>
        )}
      </div>
      {onReset && (
        <button
          type="button"
          onClick={onReset}
          style={{
            fontSize: 9.5,
            padding: '2px 6px',
            border: '1px solid var(--border)',
            color: 'var(--text-muted)',
            flexShrink: 0,
          }}
        >
          <RotateCcw size={10} /> {resetLabel}
        </button>
      )}
    </div>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>{children}</div>
  </div>
);

export const SettingsRow: React.FC<{
  label: string;
  desc?: string;
  settingId?: string;
  highlighted?: boolean;
  children: React.ReactNode;
}> = ({ label, desc, settingId, highlighted = false, children }) => (
  <div
    data-setting-id={settingId}
    style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      padding: highlighted ? '5px 6px' : '5px 0',
      margin: highlighted ? '0 -6px' : 0,
      minHeight: 28,
      borderRadius: highlighted ? 4 : 0,
      background: highlighted ? 'rgba(99, 102, 241, 0.14)' : 'transparent',
      boxShadow: highlighted ? 'inset 2px 0 0 rgba(129, 140, 248, 0.85)' : 'none',
      transition: 'background 0.25s ease, box-shadow 0.25s ease, padding 0.2s ease',
    }}
  >
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, flex: 1 }}>
      <span style={{ fontSize: 11, color: 'var(--text-primary)', fontWeight: 500 }}>{label}</span>
      {desc && (
        <span style={{ fontSize: 9.5, color: 'var(--text-muted)', lineHeight: 1.35 }}>{desc}</span>
      )}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>{children}</div>
  </div>
);

export const SettingsToggle: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}> = ({ checked, onChange, label, disabled = false }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    style={{
      width: 32,
      height: 17,
      padding: 2,
      borderRadius: 99,
      border: `1px solid ${checked ? 'rgba(99, 102, 241, 0.65)' : 'var(--border-strong)'}`,
      background: checked ? 'var(--accent-purple, #6366F1)' : 'rgba(255, 255, 255, 0.06)',
      justifyContent: checked ? 'flex-end' : 'flex-start',
      opacity: disabled ? 0.45 : 1,
      transition: 'background .14s, border-color .14s',
      flexShrink: 0,
    }}
  >
    <span
      style={{
        width: 11,
        height: 11,
        borderRadius: '50%',
        background: checked ? '#FFFFFF' : 'var(--text-secondary)',
        display: 'block',
      }}
    />
  </button>
);

export const SettingsColorRow: React.FC<{
  label: string;
  desc?: string;
  settingId?: string;
  highlighted?: boolean;
  value: string;
  onChange: (val: string) => void;
  onReset?: () => void;
}> = ({ label, desc, settingId, highlighted, value, onChange, onReset }) => (
  <SettingsRow label={label} desc={desc} settingId={settingId} highlighted={highlighted}>
    <input
      type="color"
      value={value}
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      style={{
        width: 26,
        height: 20,
        padding: 0,
        border: '1px solid var(--border-strong)',
        borderRadius: 3,
        background: 'transparent',
        cursor: 'pointer',
      }}
    />
    <span className="mono muted" style={{ fontSize: 10, minWidth: 52 }}>
      {value.toUpperCase()}
    </span>
    {onReset && (
      <button
        type="button"
        onClick={onReset}
        title="Reset to inherited default"
        style={{ padding: '2px 5px', fontSize: 9.5, border: '1px solid var(--border)' }}
      >
        Auto
      </button>
    )}
  </SettingsRow>
);

export function matchesSettingsQuery(query: string, ...terms: Array<string | undefined>): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = terms.filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every((part) => hay.includes(part));
}
