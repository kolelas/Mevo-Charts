import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  drawIndPreview,
  IND_CATALOG,
  IND_DESC,
  normalizeIndicatorId,
  sortIndicatorsAlphabetically,
} from '../engine/indicators';
import { scriptLibrary } from '../engine/scriptStorage';
import type { ChartConfig, IndicatorConfig } from '../types/mevo';

interface IndicatorModalProps {
  open: boolean;
  aiOpen?: boolean;
  chart: ChartConfig;
  onClose: () => void;
  onAddIndicator: (indId: string, keepOpen: boolean) => void;
  onAddCustomIndicatorConfig?: (config: IndicatorConfig) => void;
  onUpdateIndicators: (next: IndicatorConfig[]) => void;
  onApplyTemplate: (tpl: 'trend' | 'vol' | 'flow') => void;
  onAddCustomScript: (base: string, period: number, name: string) => void;
  onAskAi: (indFullName: string) => void;
  onOpenScriptStudio?: (scriptId?: string) => void;
}

interface CustomScript {
  name: string;
  base: string;
  period: number;
  color: string;
}

export const IndicatorModal: React.FC<IndicatorModalProps> = ({
  open,
  aiOpen = false,
  chart,
  onClose,
  onAddIndicator,
  onAddCustomIndicatorConfig,
  onUpdateIndicators,
  onApplyTemplate,
  onAddCustomScript,
  onAskAi,
  onOpenScriptStudio,
}) => {
  const [nav, setNav] = useState<string>('discover');
  const [selectedId, setSelectedId] = useState<string>('ema');
  const [search, setSearch] = useState<string>('');
  const [shuffleSeed, setShuffleSeed] = useState<number>(1);
  const [libraryScripts, setLibraryScripts] = useState<ReturnType<typeof scriptLibrary.loadScripts>>([]);

  useEffect(() => {
    if (open) {
      setLibraryScripts(scriptLibrary.loadScripts());
    }
  }, [open]);
  const [favs, setFavs] = useState<string[]>(() => {
    try {
      const sf = JSON.parse(localStorage.getItem('mevo_ind_favs') || 'null');
      return Array.isArray(sf) ? sf : ['ema', 'vwap', 'rsi', 'bb', 'supertrend'];
    } catch {
      return ['ema', 'vwap', 'rsi', 'bb', 'supertrend'];
    }
  });
  const [customScripts, setCustomScripts] = useState<CustomScript[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('mevo_custom_scripts') || '[]');
    } catch {
      return [];
    }
  });
  const [csName, setCsName] = useState('');
  const [csBase, setCsBase] = useState('ema');
  const [csPeriod, setCsPeriod] = useState('9');
  const [csCode, setCsCode] = useState('');

  const searchRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => searchRef.current?.focus(), 40);
    }
  }, [open]);

  const toggleFav = (id: string) => {
    setFavs((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem('mevo_ind_favs', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const filteredList = useMemo(() => {
    const q = search.toLowerCase().trim();
    let list = IND_CATALOG.slice();
    if (nav === 'favorites') list = list.filter((m) => favs.includes(m.id));
    else if (nav === 'orderflow') list = list.filter((m) => ['vwap', 'avwap', 'obv', 'mfi', 'cvd', 'bardelta'].includes(m.id));
    else if (nav === 'basic') list = list.filter((m) => !['vwap', 'avwap', 'obv', 'mfi', 'cvd', 'bardelta'].includes(m.id));
    else if (['Trend', 'Momentum', 'Volatility', 'Volume', 'Structure'].includes(nav)) {
      list = list.filter((m) => m.cat === nav);
    }
    if (q) {
      list = list.filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.full.toLowerCase().includes(q) ||
          m.cat.toLowerCase().includes(q) ||
          (IND_DESC[m.id]?.desc || '').toLowerCase().includes(q)
      );
    }
    if (nav === 'az') {
      return sortIndicatorsAlphabetically(list);
    }
    return list;
  }, [nav, search, favs]);

  const effectiveSelectedId = useMemo(() => {
    if (filteredList.find((m) => m.id === selectedId)) return selectedId;
    return filteredList[0]?.id || 'ema';
  }, [filteredList, selectedId]);

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      drawIndPreview(previewCanvasRef.current, effectiveSelectedId);
    });
    return () => cancelAnimationFrame(raf);
  }, [open, effectiveSelectedId]);

  if (!open) return null;

  const sel = IND_CATALOG.find((m) => m.id === effectiveSelectedId) || IND_CATALOG[0];
  const sd = IND_DESC[sel.id] || { tag: sel.cat, date: 'Built-in', desc: '' };
  const selFav = favs.includes(sel.id);

  const navGroups = [
    {
      title: 'Yours',
      items: [
        { id: 'favorites', label: 'Favorites', cnt: favs.length },
        { id: 'scripts', label: 'My scripts', cnt: customScripts.length },
        { id: 'bring', label: 'Bring a script', cnt: '' },
      ],
    },
    {
      title: 'Built-in',
      items: [
        { id: 'basic', label: 'Basic', cnt: IND_CATALOG.filter((m) => !['vwap', 'avwap', 'obv', 'mfi', 'cvd', 'bardelta'].includes(m.id)).length },
        { id: 'orderflow', label: 'Order flow', cnt: 6 },
        { id: 'active', label: 'Active on chart', cnt: chart.indicators.length },
      ],
    },
    {
      title: 'Library',
      items: [
        { id: 'discover', label: 'Discover', cnt: '' },
        { id: 'templates', label: 'Templates', cnt: 3 },
        { id: 'all', label: 'All indicators', cnt: IND_CATALOG.length },
        { id: 'az', label: 'A–Z', cnt: IND_CATALOG.length },
      ],
    },
    {
      title: 'Families',
      items: [
        { id: 'Trend', label: 'Trend', cnt: IND_CATALOG.filter((m) => m.cat === 'Trend').length },
        { id: 'Momentum', label: 'Momentum', cnt: IND_CATALOG.filter((m) => m.cat === 'Momentum').length },
        { id: 'Volatility', label: 'Volatility', cnt: IND_CATALOG.filter((m) => m.cat === 'Volatility').length },
        { id: 'Volume', label: 'Volume & Flow', cnt: IND_CATALOG.filter((m) => m.cat === 'Volume').length },
        { id: 'Structure', label: 'Structure', cnt: IND_CATALOG.filter((m) => m.cat === 'Structure').length },
      ],
    },
  ];

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose();
      return;
    }
    if (!filteredList.length) return;
    const idx = Math.max(0, filteredList.findIndex((m) => m.id === effectiveSelectedId));
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      setSelectedId(filteredList[(idx + 1) % filteredList.length].id);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setSelectedId(filteredList[(idx - 1 + filteredList.length) % filteredList.length].id);
    } else if (e.key === 'Enter' && document.activeElement?.tagName !== 'BUTTON') {
      e.preventDefault();
      onAddIndicator(effectiveSelectedId, e.shiftKey);
    } else if (e.key.toLowerCase() === 'f' && document.activeElement !== searchRef.current) {
      e.preventDefault();
      toggleFav(effectiveSelectedId);
    }
  };

  const renderCard = (m: (typeof IND_CATALOG)[number]) => {
    const d = IND_DESC[m.id];
    const isFav = favs.includes(m.id);
    return (
      // biome-ignore lint/a11y/useSemanticElements: card contains nested favorite button so outer container cannot be a native button
      <div
        key={m.id}
        role="button"
        tabIndex={0}
        className={`ind-vcard ${m.id === effectiveSelectedId ? 'selected' : ''}`}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('.ind-fav-btn')) return;
          setSelectedId(m.id);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setSelectedId(m.id);
          }
        }}
        onDoubleClick={() => onAddIndicator(m.id, false)}
      >
        <div className="ind-thumb-wrap">
          <ThumbCanvas id={m.id} />
          <button type="button"
            className={`ind-fav-btn ${isFav ? 'fav' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              toggleFav(m.id);
            }}
            title="Toggle Favorite"
          >
            {isFav ? '★' : '☆'}
          </button>
        </div>
        <div className="ind-vcard-meta">
          <div className="ind-vcard-badge">{d?.tag || m.cat}</div>
          <div className="ind-vcard-title">{m.full}</div>
          <div className="ind-vcard-sub">
            {m.cat} · {m.overlay ? 'Overlay' : 'Sub-pane'}
          </div>
        </div>
      </div>
    );
  };

  const topIds = ['ema', 'supertrend', 'vwap'];
  const topCards = topIds.map((id) => IND_CATALOG.find((m) => m.id === id)!).filter(Boolean);
  const rest = IND_CATALOG.filter((m) => !topIds.includes(m.id));
  const rotated = rest.slice(shuffleSeed % rest.length).concat(rest.slice(0, shuffleSeed % rest.length));

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside content */
    <div
      className={`modal-bg open ${aiOpen ? 'ind-modal-with-ai' : ''}`}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="ind-tray" role="dialog" aria-label="Indicators">
        <div className="ind-tray-hdr">
          <div className="ind-tray-title">Indicators</div>
          <div className="ind-tray-search">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#6E7A8A" strokeWidth="2">
              <title>Search indicators</title>
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.3-4.3" />
            </svg>
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search indicators, concepts or aliases"
              autoComplete="off"
            />
          </div>
          <button type="button" onClick={onClose} style={{ fontSize: 16, padding: '4px 8px' }}>
            ✕
          </button>
        </div>

        <div className="ind-tray-body">
          <nav className="ind-nav">
            {navGroups.map((g) => (
              <React.Fragment key={g.title}>
                <div className="ind-nav-sec">{g.title}</div>
                {g.items.map((it) => (
                  <button type="button"
                    key={it.id}
                    className={`ind-nav-btn ${nav === it.id ? 'active' : ''}`}
                    onClick={() => setNav(it.id)}
                  >
                    <span>{it.label}</span>
                    <span className="cnt">{it.cnt}</span>
                  </button>
                ))}
              </React.Fragment>
            ))}
          </nav>

          <div className="ind-center">
            {nav === 'active' ? (
              <>
                <div className="ind-sec-hdr">
                  <span>
                    Active on {chart.symbol} ({chart.tf})
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {chart.indicators.length ? (
                    chart.indicators.map((ind, i) => {
                      const isCustom = ind.kind === 'mevo-script';
                      const indId = normalizeIndicatorId(ind.id);
                      const m = IND_CATALOG.find((x) => x.id === indId);
                      const name = isCustom ? ind.scriptName || 'MEVO Script' : m?.full || ind.id;
                      const cat = isCustom ? 'MEVO Script' : m?.cat || 'Custom';
                      const overlayLabel = isCustom
                        ? ind.scriptOverlay !== false
                          ? 'Overlay'
                          : 'Sub-pane'
                        : m?.overlay
                        ? 'Overlay'
                        : 'Sub-pane';
                      return (
                        <div
                          key={ind.uid}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            background: 'var(--glass-bg-card)',
                            padding: '8px 12px',
                            border: 'none',
                            boxShadow: 'var(--glass-specular-soft)',
                            borderRadius: 6,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <input
                              type="color"
                              value={ind.color}
                              onChange={(e) => {
                                const next = chart.indicators.map((x, idx) =>
                                  idx === i ? { ...x, color: e.target.value } : x
                                );
                                onUpdateIndicators(next);
                              }}
                              style={{ width: 26, height: 22, padding: 0, border: 'none', background: 'none', cursor: 'pointer' }}
                            />
                            <div>
                              <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{name}</div>
                              <div className="muted" style={{ fontSize: 11.5 }}>
                                {cat} · {overlayLabel}
                              </div>
                            </div>
                            {ind.period > 0 && !isCustom && (
                              <label className="muted" style={{ fontSize: 11.5, marginLeft: 8 }}>
                                Period{' '}
                                <input
                                  type="number"
                                  value={ind.period}
                                  onChange={(e) => {
                                    const val = Math.max(2, Number(e.target.value) || 14);
                                    const next = chart.indicators.map((x, idx) =>
                                      idx === i ? { ...x, period: val } : x
                                    );
                                    onUpdateIndicators(next);
                                  }}
                                  style={{ width: 54, padding: '2px 5px', marginLeft: 4 }}
                                />
                              </label>
                            )}
                            {!isCustom && indId === 'avwap' && (
                              <label className="muted" style={{ fontSize: 11.5, marginLeft: 8 }}>
                                Anchor{' '}
                                <select
                                  value={String(ind.params?.anchorMode || 'swing-low')}
                                  onChange={(e) => {
                                    const next = chart.indicators.map((x, idx) =>
                                      idx === i
                                        ? {
                                            ...x,
                                            params: { ...(x.params || {}), anchorMode: e.target.value },
                                          }
                                        : x
                                    );
                                    onUpdateIndicators(next);
                                  }}
                                  style={{ padding: '2px 5px', marginLeft: 4 }}
                                >
                                  <option value="swing-low">Swing Low</option>
                                  <option value="swing-high">Swing High</option>
                                  <option value="first-bar">First Bar</option>
                                </select>
                              </label>
                            )}
                            {!isCustom && indId === 'cvd' && (
                              <label className="muted" style={{ fontSize: 11.5, marginLeft: 8 }}>
                                Reset{' '}
                                <select
                                  value={String(ind.params?.resetMode || 'daily-utc')}
                                  onChange={(e) => {
                                    const next = chart.indicators.map((x, idx) =>
                                      idx === i
                                        ? {
                                            ...x,
                                            params: { ...(x.params || {}), resetMode: e.target.value },
                                          }
                                        : x
                                    );
                                    onUpdateIndicators(next);
                                  }}
                                  style={{ padding: '2px 5px', marginLeft: 4 }}
                                >
                                  <option value="daily-utc">Daily UTC</option>
                                  <option value="exchange-session">Exchange Session</option>
                                  <option value="none">Continuous</option>
                                </select>
                              </label>
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {isCustom && onOpenScriptStudio && (
                              <button type="button"
                                style={{ color: '#2EC4B6', background: 'rgba(46,196,182,0.14)', border: 'none' }}
                                onClick={() => {
                                  onClose();
                                  onOpenScriptStudio(ind.scriptId);
                                }}
                                title="Open this script in MEVO Script Studio"
                              >
                                Edit
                              </button>
                            )}
                            <button type="button"
                              className={ind.visible ? 'active' : ''}
                              onClick={() => {
                                const next = chart.indicators.map((x, idx) =>
                                  idx === i ? { ...x, visible: !x.visible } : x
                                );
                                onUpdateIndicators(next);
                              }}
                            >
                              {ind.visible ? 'Shown' : 'Hidden'}
                            </button>
                            <button type="button"
                              style={{ color: 'var(--bear)', background: 'rgba(224,90,90,0.12)', border: 'none' }}
                              onClick={() => onUpdateIndicators(chart.indicators.filter((_, idx) => idx !== i))}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="muted" style={{ padding: 18, textAlign: 'center' }}>
                      No active indicators on this chart. Select any indicator from Discover to add one.
                    </div>
                  )}
                </div>
              </>
            ) : nav === 'templates' ? (
              <>
                <div className="ind-sec-hdr">
                  <span>Indicator Templates</span>
                </div>
                <div className="ind-cards">
                  <button
                    type="button"
                    className="ind-vcard"
                    style={{ textAlign: 'left', padding: 0, whiteSpace: 'normal', alignItems: 'stretch' }}
                    onClick={() => onApplyTemplate('trend')}
                  >
                    <div className="ind-vcard-meta">
                      <div className="ind-vcard-badge">Template</div>
                      <div className="ind-vcard-title">Trend Following Desk</div>
                      <div className="ind-vcard-sub">EMA 20 · SMA 50 · MACD</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="ind-vcard"
                    style={{ textAlign: 'left', padding: 0, whiteSpace: 'normal', alignItems: 'stretch' }}
                    onClick={() => onApplyTemplate('vol')}
                  >
                    <div className="ind-vcard-meta">
                      <div className="ind-vcard-badge">Template</div>
                      <div className="ind-vcard-title">Volatility &amp; VWAP</div>
                      <div className="ind-vcard-sub">BB(20) · VWAP · ATR(14)</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="ind-vcard"
                    style={{ textAlign: 'left', padding: 0, whiteSpace: 'normal', alignItems: 'stretch' }}
                    onClick={() => onApplyTemplate('flow')}
                  >
                    <div className="ind-vcard-meta">
                      <div className="ind-vcard-badge">Template</div>
                      <div className="ind-vcard-title">Order Flow Momentum</div>
                      <div className="ind-vcard-sub">VWAP · OBV · MFI(14)</div>
                    </div>
                  </button>
                </div>
              </>
            ) : nav === 'scripts' || nav === 'bring' ? (
              <>
                {/* MEVO Script Studio Launch Banner */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '14px 16px',
                    background: 'linear-gradient(135deg, rgba(37,99,235,0.18), rgba(46,196,182,0.14))',
                    border: 'none',
                    boxShadow: 'var(--glass-specular-soft)',
                    borderRadius: 8,
                    marginBottom: 12,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <span
                        style={{
                          background: 'rgba(46,196,182,0.2)',
                          color: '#2EC4B6',
                          padding: '2px 7px',
                          borderRadius: 4,
                          fontWeight: 'bold',
                          fontSize: 11,
                        }}
                      >
                        λ SCRIPT STUDIO
                      </span>
                      <strong style={{ color: '#FFFFFF', fontSize: 14 }}>MEVO Script Studio</strong>
                      <span className="mono" style={{ fontSize: 11, color: '#38BDF8', background: 'rgba(56,189,248,0.15)', padding: '2px 6px', borderRadius: 4 }}>
                        v1.0
                      </span>
                    </div>
                    <p style={{ margin: '4px 0 0 0', fontSize: 12.5, lineHeight: 1.5, color: '#94A3B8' }}>
                      Develop, compile, debug, and test custom technical indicators using MEVO Script v1.0 with CodeMirror, live preview, and AI assistant.
                    </p>
                  </div>
                  <button type="button"
                    onClick={() => {
                      onClose();
                      onOpenScriptStudio?.();
                    }}
                    style={{
                      background: '#2EC4B6',
                      color: '#070B16',
                      padding: '7px 16px',
                      borderRadius: 6,
                      fontWeight: 700,
                      fontSize: 12,
                      border: 'none',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Open Script Studio
                  </button>
                </div>

                {/* Saved MEVO Scripts Library */}
                <div className="ind-sec-hdr">
                  <span>Saved MEVO Scripts ({libraryScripts.length})</span>
                  <span className="muted mono" style={{ fontSize: 11.5 }}>
                    Deterministic AST Sandbox
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
                  {libraryScripts.slice(0, 15).map((s) => (
                    <div
                      key={s.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 12px',
                        background: 'var(--glass-bg-card)',
                        border: 'none',
                        boxShadow: 'var(--glass-specular-soft)',
                        borderRadius: 6,
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <strong style={{ color: 'var(--text-primary)' }}>{s.name}</strong>
                          {s.isStarter && (
                            <span style={{ fontSize: 11, padding: '1px 5px', borderRadius: 4, background: 'rgba(37,99,235,0.25)', color: '#60A5FA', fontFamily: 'var(--font-mono)' }}>
                              STARTER
                            </span>
                          )}
                        </div>
                        <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                          {s.category} · {s.overlay ? 'Overlay' : 'Sub-pane'} · v{s.version}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button"
                          className="active"
                          onClick={() => {
                            if (onAddCustomIndicatorConfig) {
                              onAddCustomIndicatorConfig({
                                uid: `ms_${s.id}_${Date.now().toString(36).slice(2, 6)}`,
                                id: `mevo_${s.id}`,
                                period: 14,
                                color: s.overlay ? '#2EC4B6' : '#2563EB',
                                width: 1.4,
                                visible: true,
                                kind: 'mevo-script',
                                scriptId: s.id,
                                scriptName: s.name,
                                scriptSource: s.source,
                                scriptLangVersion: s.langVersion || '1.0',
                                scriptOverlay: s.overlay,
                                params: s.inputs || {},
                              });
                            } else {
                              onAddCustomScript('ema', 14, s.name);
                            }
                            onClose();
                          }}
                        >
                          Add to Chart
                        </button>
                        <button type="button"
                          onClick={() => {
                            onClose();
                            onOpenScriptStudio?.(s.id);
                          }}
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Legacy Quick Presets */}
                <div className="ind-sec-hdr">
                  <span>Quick Formula Preset (Legacy Compatibility)</span>
                </div>
                <div className="p-card" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px 80px', gap: 6 }}>
                    <input
                      value={csName}
                      onChange={(e) => setCsName(e.target.value)}
                      placeholder="Script name (e.g. Fast EMA 9)"
                    />
                    <select value={csBase} onChange={(e) => setCsBase(e.target.value)}>
                      <option value="ema">EMA</option>
                      <option value="sma">SMA</option>
                      <option value="wma">WMA</option>
                      <option value="hma">HMA</option>
                      <option value="kama">KAMA (Adaptive)</option>
                      <option value="bb">Bollinger Bands</option>
                      <option value="dc">Donchian Channels</option>
                      <option value="rsi">RSI</option>
                      <option value="atr">ATR (Wilder)</option>
                    </select>
                    <input
                      type="number"
                      min={2}
                      max={200}
                      value={csPeriod}
                      onChange={(e) => setCsPeriod(e.target.value)}
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={csCode}
                    onChange={(e) => setCsCode(e.target.value)}
                    placeholder="Optional formula notes"
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                  />
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button"
                      className="ind-add-primary"
                      style={{ width: 'auto', padding: '5px 14px' }}
                      onClick={() => {
                        const name = csName.trim() || `Custom ${csBase.toUpperCase()}`;
                        const period = Math.max(2, Math.min(200, Number(csPeriod) || 9));
                        const next = [{ name, base: csBase, period, color: '#60A5FA' }, ...customScripts];
                        setCustomScripts(next);
                        try {
                          localStorage.setItem('mevo_custom_scripts', JSON.stringify(next));
                        } catch {
                          // ignore
                        }
                        onAddCustomScript(csBase, period, name);
                        setCsName('');
                      }}
                    >
                      Save &amp; Add to Chart
                    </button>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {customScripts.length ? (
                    customScripts.map((s, i) => (
                      <div
                        key={`${s.name}_${s.base}_${s.period}_${s.color}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          background: 'var(--glass-bg-card)',
                          border: 'none',
                          boxShadow: 'var(--glass-specular-soft)',
                          borderRadius: 5,
                          padding: '6px 10px',
                        }}
                      >
                        <div>
                          <strong>{s.name}</strong>{' '}
                          <span className="muted mono" style={{ fontSize: 11.5 }}>
                            {s.base.toUpperCase()}({s.period})
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: 5 }}>
                          <button type="button" className="active" onClick={() => onAddCustomScript(s.base, s.period, s.name)}>
                            Add
                          </button>
                          <button type="button"
                            style={{ color: 'var(--bear)' }}
                            onClick={() => {
                              const next = customScripts.filter((_, idx) => idx !== i);
                              setCustomScripts(next);
                              try {
                                localStorage.setItem('mevo_custom_scripts', JSON.stringify(next));
                              } catch {
                                // ignore
                              }
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="muted" style={{ fontSize: 11 }}>
                      No custom scripts saved yet. Create one above to persist and plot it instantly.
                    </div>
                  )}
                </div>
              </>
            ) : nav === 'discover' && !search.trim() ? (
              <>
                <div className="ind-sec-hdr">
                  <span>New &amp; Featured</span>
                  <button type="button" onClick={() => setNav('all')}>See all</button>
                </div>
                <div className="ind-cards">{topCards.map(renderCard)}</div>
                <div className="ind-sec-hdr">
                  <span>More to explore</span>
                  <button type="button" onClick={() => setShuffleSeed((s) => s + 3)}>⇄ Shuffle</button>
                </div>
                <div className="ind-cards">{rotated.slice(0, 9).map(renderCard)}</div>
              </>
            ) : (
              <>
                <div className="ind-sec-hdr">
                  <span>
                    {nav === 'all'
                      ? 'All Indicators'
                      : nav === 'az'
                      ? 'A–Z'
                      : nav === 'favorites'
                      ? 'Favorites'
                      : nav}
                  </span>
                  <span className="muted mono" style={{ fontSize: 11.5 }}>
                    {filteredList.length} items
                  </span>
                </div>
                <div className="ind-cards">
                  {filteredList.length ? (
                    filteredList.map(renderCard)
                  ) : (
                    <div className="muted" style={{ padding: 18 }}>
                      No matching indicators found.
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <aside className="ind-preview">
            <div className="ind-preview-scroll">
              <div className="ind-preview-canvas-wrap">
                <canvas ref={previewCanvasRef} />
              </div>
              <div className="muted" style={{ fontSize: 10.5, letterSpacing: '0.02em', marginTop: -4 }}>
                Schematic preview
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                {sel.cat} · {sd.date} · {sel.overlay ? 'Overlay' : 'Sub-pane'}
              </div>
              <div style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.015em', color: 'var(--text-primary)', lineHeight: 1.25 }}>
                {sel.full}
              </div>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>{sd.desc}</p>
              <div className="p-card" style={{ marginTop: 4 }}>
                <div className="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
                  <div className="kv">
                    <span>Short Name</span>
                    <span>{sel.name}</span>
                  </div>
                  <div className="kv">
                    <span>Default Period</span>
                    <span>{sel.period > 0 ? sel.period : 'Session'}</span>
                  </div>
                  <div className="kv">
                    <span>Placement</span>
                    <span>{sel.overlay ? 'Main Price Pane' : 'Dedicated Sub-pane'}</span>
                  </div>
                </div>
              </div>
              {sel.spec && (
                <div className="p-card" style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="p-title" style={{ marginBottom: 2 }}>
                    <span>Engineering Spec</span>
                    <span className="na-badge" style={{ color: 'var(--bull)', background: 'rgba(46,196,182,0.14)', border: 'none' }}>
                      Causal · Non-Repainting
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: 11.5, color: 'var(--brass-bright)', wordBreak: 'break-word' }}>
                    {sel.spec.formula}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    <strong>Calculation:</strong> {sel.spec.calculation}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    <strong>Parameters:</strong>{' '}
                    {sel.spec.parameters.map((p) => `${p.name}=${p.defaultValue} (${p.description})`).join(' · ')}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    <strong>Outputs:</strong> {sel.spec.outputs.join(', ')} · <strong>Render:</strong> {sel.spec.rendering}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    <strong>Historical:</strong> {sel.spec.historicalBehavior}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    <strong>Realtime:</strong> {sel.spec.realtimeBehavior}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                    <strong>Bounds:</strong> {sel.spec.errorHandling}
                  </div>
                </div>
              )}
            </div>
            <div className="ind-preview-actions">
              <button type="button" className="ind-add-primary" onClick={() => onAddIndicator(sel.id, false)}>
                Add to chart &nbsp;↵
              </button>
              <div className="ind-preview-row">
                <button type="button" className={selFav ? 'active' : ''} onClick={() => toggleFav(sel.id)}>
                  {selFav ? '★ Favorited' : '☆ Favorite'}
                </button>
                <button type="button" onClick={() => onAskAi(sel.full)}>Ask AI</button>
              </div>
            </div>
          </aside>
        </div>

        <div className="ind-tray-ftr">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span>
              <span className="ind-kbd">↑</span>
              <span className="ind-kbd">↓</span>Browse
            </span>
            <span>
              <span className="ind-kbd">↵</span>Add
            </span>
            <span>
              <span className="ind-kbd">⇧</span>
              <span className="ind-kbd">↵</span>Add, keep open
            </span>
            <span>
              <span className="ind-kbd">F</span>Favorite
            </span>
            <span>
              <span className="ind-kbd">Esc</span>Close
            </span>
          </div>
          <div className="mono">
            {filteredList.length} of {IND_CATALOG.length} indicators · {chart.indicators.length} active
          </div>
        </div>
      </div>
    </div>
  );
};

const ThumbCanvas: React.FC<{ id: string }> = ({ id }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const raf = requestAnimationFrame(() => drawIndPreview(ref.current, id));
    return () => cancelAnimationFrame(raf);
  }, [id]);
  return <canvas ref={ref} />;
};
