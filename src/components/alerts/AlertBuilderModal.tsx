import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ALERT_CONDITION_CATALOG,
  ALERT_CONDITION_MAP,
  createConditionGroup,
  createConditionLeaf,
  DEFAULT_ALERT_DELIVERY,
  DELIVERY_PROVIDERS,
  formatConditionTree,
  validateAlertDefinition,
  type AlertCategory,
  type AlertConditionGroup,
  type AlertConditionId,
  type AlertConditionLeaf,
  type AlertConditionNode,
  type AlertEvalTiming,
  type AlertFrequencyMode,
  type AlertPriority,
  type AlertTargetMode,
  type InstitutionalAlert,
} from '../../engine/alerts';
import { DEFAULT_BINANCE_SYMBOLS, INSTRUMENTS } from '../../engine/marketData';
import type { WatchlistRecord } from '../../engine/scanner/types';
import { PRIMARY_UI_TIMEFRAMES, ALL_TIMEFRAMES } from '../../engine/timeframes';
import type { MarketType, Timeframe } from '../../types/mevo';

interface AlertBuilderModalProps {
  open: boolean;
  initialAlert?: InstitutionalAlert | null;
  defaultSymbol: string;
  defaultMarket: MarketType;
  defaultTimeframe: Timeframe;
  defaultPrice: number | null;
  catalogSymbols?: string[];
  watchlists: WatchlistRecord[];
  onClose: () => void;
  onSave: (alert: InstitutionalAlert) => void;
}

function updateNodeAtPath(
  root: AlertConditionGroup,
  path: string[],
  updater: (node: AlertConditionNode) => AlertConditionNode | null
): AlertConditionGroup {
  if (path.length === 0) {
    const res = updater(root);
    return (res && res.kind === 'group' ? res : root) as AlertConditionGroup;
  }
  const [head, ...rest] = path;
  const nextChildren: AlertConditionNode[] = [];
  for (const child of root.children) {
    if (child.id !== head) {
      nextChildren.push(child);
      continue;
    }
    if (rest.length === 0) {
      const updated = updater(child);
      if (updated) nextChildren.push(updated);
    } else if (child.kind === 'group') {
      nextChildren.push(updateNodeAtPath(child, rest, updater));
    }
  }
  return { ...root, children: nextChildren };
}

export const AlertBuilderModal: React.FC<AlertBuilderModalProps> = ({
  open,
  initialAlert,
  defaultSymbol,
  defaultMarket,
  defaultTimeframe,
  defaultPrice,
  catalogSymbols = [],
  watchlists,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [priority, setPriority] = useState<AlertPriority>('medium');
  const [targetMode, setTargetMode] = useState<AlertTargetMode>('single');
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [marketType, setMarketType] = useState<MarketType>(defaultMarket);
  const [multiInput, setMultiInput] = useState('');
  const [watchlistId, setWatchlistId] = useState(watchlists[0]?.id || '');
  const [rootGroup, setRootGroup] = useState<AlertConditionGroup>(() =>
    createConditionGroup('AND', [
      createConditionLeaf('price_cross_above', defaultTimeframe, {
        threshold: defaultPrice ?? 0,
        evalTiming: 'intrabar',
      }),
    ])
  );
  const [frequency, setFrequency] = useState<AlertFrequencyMode>('once');
  const [cooldownSeconds, setCooldownSeconds] = useState(60);
  const [maxTriggers, setMaxTriggers] = useState<string>('1');
  const [expiresHours, setExpiresHours] = useState<string>('0');
  const [inApp, setInApp] = useState(true);
  const [soundChime, setSoundChime] = useState(true);
  const [browserDesktop, setBrowserDesktop] = useState(false);

  const symbolPool = useMemo(() => {
    const all = new Set<string>([
      defaultSymbol,
      ...catalogSymbols,
      ...DEFAULT_BINANCE_SYMBOLS.spot.map((s) => s.symbol),
      ...DEFAULT_BINANCE_SYMBOLS.usdm.map((s) => s.symbol),
      ...DEFAULT_BINANCE_SYMBOLS.coinm.map((s) => s.symbol),
      ...INSTRUMENTS.map((i) => i.symbol),
    ]);
    return Array.from(all).slice(0, 120);
  }, [defaultSymbol, catalogSymbols]);

  const defaultsRef = useRef({ defaultSymbol, defaultMarket, defaultTimeframe, defaultPrice, watchlists });
  defaultsRef.current = { defaultSymbol, defaultMarket, defaultTimeframe, defaultPrice, watchlists };

  useEffect(() => {
    if (!open) return;
    const defs = defaultsRef.current;
    if (initialAlert) {
      setName(initialAlert.name);
      setNote(initialAlert.note);
      setPriority(initialAlert.priority);
      setTargetMode(initialAlert.target.mode);
      setSymbol(initialAlert.target.symbol);
      setMarketType(initialAlert.target.marketType);
      setMultiInput(
        (initialAlert.target.symbols || []).map((s) => s.symbol).join(', ')
      );
      setWatchlistId(initialAlert.target.watchlistId || defs.watchlists[0]?.id || '');
      setRootGroup(JSON.parse(JSON.stringify(initialAlert.rootGroup)) as AlertConditionGroup);
      setFrequency(initialAlert.frequency);
      setCooldownSeconds(initialAlert.cooldownSeconds);
      setMaxTriggers(initialAlert.maxTriggers != null ? String(initialAlert.maxTriggers) : '');
      if (initialAlert.expiresAtMs && initialAlert.expiresAtMs > Date.now()) {
        const hrs = Math.max(1, Math.round((initialAlert.expiresAtMs - Date.now()) / 3_600_000));
        setExpiresHours(String(hrs));
      } else {
        setExpiresHours('0');
      }
      setInApp(initialAlert.delivery.inApp);
      setSoundChime(initialAlert.delivery.soundChime);
      setBrowserDesktop(initialAlert.delivery.browserDesktop);
    } else {
      const px = defs.defaultPrice != null && Number.isFinite(defs.defaultPrice) ? Number(defs.defaultPrice.toPrecision(6)) : 0;
      setName(`${defs.defaultSymbol} Alert`);
      setNote('');
      setPriority('medium');
      setTargetMode('single');
      setSymbol(defs.defaultSymbol);
      setMarketType(defs.defaultMarket);
      setMultiInput(`${defs.defaultSymbol}, ETHUSDT, SOLUSDT`);
      setWatchlistId(defs.watchlists[0]?.id || '');
      setRootGroup(
        createConditionGroup('AND', [
          createConditionLeaf('price_cross_above', defs.defaultTimeframe, {
            threshold: px,
            evalTiming: 'intrabar',
          }),
        ])
      );
      setFrequency('once');
      setCooldownSeconds(60);
      setMaxTriggers('1');
      setExpiresHours('0');
      setInApp(true);
      setSoundChime(true);
      setBrowserDesktop(false);
    }
  }, [open, initialAlert]);

  const draftAlert: InstitutionalAlert = useMemo(() => {
    const now = Date.now();
    const wl = watchlists.find((w) => w.id === watchlistId);
    const parsedMulti = multiInput
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
      .map((s) => ({ symbol: s, marketType }));

    const hrsNum = Number(expiresHours);
    const expiresAtMs = Number.isFinite(hrsNum) && hrsNum > 0 ? now + hrsNum * 3_600_000 : null;
    const maxTrigNum = Number(maxTriggers);
    const baseTriggerCount = initialAlert?.triggerCount ?? 0;

    return {
      id: initialAlert?.id || `alt_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      schemaVersion: 2,
      name: name.trim() || `${symbol} Alert`,
      note: note.trim(),
      status: initialAlert?.status === 'paused' ? 'paused' : 'active',
      priority,
      target: {
        mode: targetMode,
        symbol: symbol.toUpperCase(),
        marketType,
        ...(targetMode === 'multi_symbol' ? { symbols: parsedMulti } : {}),
        ...(targetMode === 'watchlist' ? { watchlistId, watchlistName: wl?.name } : {}),
      },
      rootGroup,
      frequency,
      cooldownSeconds,
      maxTriggers:
        frequency === 'once'
          ? Math.max(1, baseTriggerCount + (initialAlert?.status === 'triggered' ? 1 : 0))
          : Number.isFinite(maxTrigNum) && maxTrigNum > 0
            ? Math.floor(maxTrigNum)
            : null,
      expiresAtMs,
      delivery: {
        ...DEFAULT_ALERT_DELIVERY,
        inApp,
        soundChime,
        browserDesktop,
      },
      createdAtMs: initialAlert?.createdAtMs ?? now,
      updatedAtMs: now,
      triggerCount: baseTriggerCount,
      sourceOrigin: initialAlert?.sourceOrigin || 'user',
      runtimeState:
        initialAlert?.id && initialAlert.status === 'active'
          ? initialAlert.runtimeState || {}
          : {},
    };
  }, [
    initialAlert,
    name,
    note,
    priority,
    targetMode,
    symbol,
    marketType,
    multiInput,
    watchlistId,
    watchlists,
    rootGroup,
    frequency,
    cooldownSeconds,
    maxTriggers,
    expiresHours,
    inApp,
    soundChime,
    browserDesktop,
  ]);

  const validation = useMemo(() => {
    const wlIds = new Set(watchlists.map((w) => w.id));
    return validateAlertDefinition(draftAlert, wlIds);
  }, [draftAlert, watchlists]);

  if (!open) return null;

  const renderConditionNode = (node: AlertConditionNode, path: string[], depth = 0): React.ReactNode => {
    if (node.kind === 'group') {
      return (
        <div
          key={node.id}
          style={{
            border: 'none',
            boxShadow: 'var(--glass-specular-soft)',
            borderRadius: 5,
            padding: 8,
            background: depth === 0 ? 'rgba(9, 13, 22, 0.7)' : 'rgba(20, 29, 48, 0.45)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="muted mono" style={{ fontSize: 11 }}>
                {depth === 0 ? 'ROOT LOGIC' : 'SUB-GROUP'}
              </span>
              <select
                value={node.operator}
                onChange={(e) => {
                  const op = e.target.value as 'AND' | 'OR' | 'NOT';
                  setRootGroup((prev) =>
                    updateNodeAtPath(prev, path, (cur) =>
                      cur.kind === 'group' ? { ...cur, operator: op } : cur
                    )
                  );
                }}
                style={{ fontSize: 12, fontWeight: 600, padding: '4px 8px' }}
              >
                <option value="AND">ALL (AND)</option>
                <option value="OR">ANY (OR)</option>
                <option value="NOT">NEGATE (NOT)</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                onClick={() =>
                  setRootGroup((prev) =>
                    updateNodeAtPath(prev, path, (cur) =>
                      cur.kind === 'group'
                        ? {
                            ...cur,
                            children: [
                              ...cur.children,
                              createConditionLeaf('rsi_above', defaultTimeframe, { threshold: 70, period: 14 }),
                            ],
                          }
                        : cur
                    )
                  )
                }
                style={{ fontSize: 11.5, padding: '4px 8px', color: 'var(--bull)' }}
              >
                + Condition
              </button>
              {depth < 2 && (
                <button
                  type="button"
                  onClick={() =>
                    setRootGroup((prev) =>
                      updateNodeAtPath(prev, path, (cur) =>
                        cur.kind === 'group'
                          ? {
                              ...cur,
                              children: [
                                ...cur.children,
                                createConditionGroup('OR', [
                                  createConditionLeaf('bos_bullish', defaultTimeframe),
                                ]),
                              ],
                            }
                          : cur
                      )
                    )
                  }
                  style={{ fontSize: 11.5, padding: '4px 8px', color: 'var(--brass-bright)' }}
                >
                  + Group
                </button>
              )}
              {depth > 0 && (
                <button
                  type="button"
                  onClick={() => setRootGroup((prev) => updateNodeAtPath(prev, path, () => null))}
                  style={{ fontSize: 11.5, padding: '4px 8px', color: 'var(--bear)' }}
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {node.children.length === 0 ? (
            <div className="muted" style={{ fontSize: 12, padding: 4 }}>
              Empty group — add at least one condition.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {node.children.map((ch) => renderConditionNode(ch, [...path, ch.id], depth + 1))}
            </div>
          )}
        </div>
      );
    }

    const meta = ALERT_CONDITION_MAP[node.conditionId] || ALERT_CONDITION_CATALOG[0];
    const cats: Array<{ id: AlertCategory; label: string }> = [
      { id: 'price', label: 'Price' },
      { id: 'indicator', label: 'Indicator' },
      { id: 'structure', label: 'Structure' },
      { id: 'volume', label: 'Vol/ATR' },
    ];
    const filteredConds = ALERT_CONDITION_CATALOG.filter((c) => c.category === node.category);

    const updateLeaf = (patch: Partial<AlertConditionLeaf>) => {
      setRootGroup((prev) =>
        updateNodeAtPath(prev, path, (cur) => (cur.kind === 'condition' ? { ...cur, ...patch } : cur))
      );
    };

    return (
      <div
        key={node.id}
        style={{
          border: 'none',
          boxShadow: 'var(--glass-specular-soft)',
          borderRadius: 4,
          padding: 8,
          background: 'rgba(13, 19, 32, 0.85)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <select
            value={node.category}
            onChange={(e) => {
              const cat = e.target.value as AlertCategory;
              const first = ALERT_CONDITION_CATALOG.find((c) => c.category === cat) || ALERT_CONDITION_CATALOG[0];
              const fresh = createConditionLeaf(first.id, node.timeframe);
              updateLeaf({
                category: cat,
                conditionId: first.id,
                threshold: fresh.threshold,
                period: fresh.period,
                fastPeriod: fresh.fastPeriod,
                slowPeriod: fresh.slowPeriod,
                multiplier: fresh.multiplier,
                lookback: fresh.lookback,
              });
            }}
            style={{ fontSize: 12, width: 96 }}
          >
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>

          <select
            value={node.conditionId}
            onChange={(e) => {
              const cid = e.target.value as AlertConditionId;
              const fresh = createConditionLeaf(cid, node.timeframe);
              updateLeaf({
                conditionId: cid,
                category: fresh.category,
                threshold:
                  fresh.category === 'price' && cid.startsWith('price_') && defaultPrice
                    ? Number(defaultPrice.toPrecision(6))
                    : fresh.threshold,
                period: fresh.period,
                fastPeriod: fresh.fastPeriod,
                slowPeriod: fresh.slowPeriod,
                multiplier: fresh.multiplier,
                lookback: fresh.lookback,
              });
            }}
            style={{ fontSize: 12, flex: 1, minWidth: 180 }}
          >
            {filteredConds.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>

          <select
            value={node.timeframe}
            onChange={(e) => updateLeaf({ timeframe: e.target.value as Timeframe })}
            title="Per-condition Timeframe (supports multi-timeframe confluence)"
            style={{ fontSize: 12, width: 68 }}
          >
            {Array.from(new Set([...PRIMARY_UI_TIMEFRAMES, ...ALL_TIMEFRAMES])).map((tf) => (
              <option key={tf} value={tf}>
                {tf}
              </option>
            ))}
          </select>

          <select
            value={meta.category === 'structure' ? 'closed_bar' : node.evalTiming}
            disabled={meta.category === 'structure'}
            onChange={(e) => updateLeaf({ evalTiming: e.target.value as AlertEvalTiming })}
            title="Closed Bar (non-repainting) vs Intrabar live evaluation"
            style={{ fontSize: 11.5, width: 100 }}
          >
            <option value="closed_bar">Closed Bar</option>
            <option value="intrabar">Intrabar Live</option>
          </select>

          <button
            type="button"
            onClick={() => setRootGroup((prev) => updateNodeAtPath(prev, path, () => null))}
            title="Remove condition"
            style={{ padding: '4px 8px', color: 'var(--bear)', fontSize: 12 }}
          >
            ✕
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
          {meta.needsThreshold && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span className="muted">{meta.thresholdLabel || 'Value'}:</span>
              <input
                type="number"
                step="any"
                value={node.threshold ?? ''}
                onChange={(e) => updateLeaf({ threshold: Number(e.target.value) })}
                style={{ width: 98, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}
              />
            </label>
          )}
          {meta.needsPeriod && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span className="muted">{meta.periodLabel || 'Period'}:</span>
              <input
                type="number"
                min={1}
                max={500}
                value={node.period ?? 14}
                onChange={(e) => updateLeaf({ period: Number(e.target.value) })}
                style={{ width: 64, fontFamily: 'var(--font-mono)' }}
              />
            </label>
          )}
          {meta.needsFastSlow && (
            <>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span className="muted">Fast:</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={node.fastPeriod ?? 9}
                  onChange={(e) => updateLeaf({ fastPeriod: Number(e.target.value) })}
                  style={{ width: 58, fontFamily: 'var(--font-mono)' }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span className="muted">Slow:</span>
                <input
                  type="number"
                  min={2}
                  max={500}
                  value={node.slowPeriod ?? 21}
                  onChange={(e) => updateLeaf({ slowPeriod: Number(e.target.value) })}
                  style={{ width: 58, fontFamily: 'var(--font-mono)' }}
                />
              </label>
            </>
          )}
          {meta.needsMultiplier && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span className="muted">{meta.multiplierLabel || 'Mult'}:</span>
              <input
                type="number"
                step="0.1"
                value={node.multiplier ?? 2}
                onChange={(e) => updateLeaf({ multiplier: Number(e.target.value) })}
                style={{ width: 64, fontFamily: 'var(--font-mono)' }}
              />
            </label>
          )}
          {meta.needsLookback && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span className="muted">{meta.lookbackLabel || 'Lookback'}:</span>
              <input
                type="number"
                min={1}
                max={200}
                value={node.lookback ?? 1}
                onChange={(e) => updateLeaf({ lookback: Number(e.target.value) })}
                style={{ width: 56, fontFamily: 'var(--font-mono)' }}
              />
            </label>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
            <span className="muted">Symbol Override:</span>
            <input
              placeholder="Target Default"
              value={node.symbol || ''}
              onChange={(e) => updateLeaf({ symbol: e.target.value ? e.target.value.toUpperCase() : undefined })}
              style={{ width: 104, fontFamily: 'var(--font-mono)', fontSize: 11.5 }}
            />
          </label>
        </div>
        <div className="muted" style={{ fontSize: 11.5 }}>
          {meta.description}
        </div>
      </div>
    );
  };

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: modal backdrop dismisses dialog when clicking outside panel */
    <div
      role="presentation"
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" style={{ maxWidth: 740, width: '94vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-hdr">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h3>{initialAlert ? 'Edit Institutional Alert' : 'Institutional Alert Builder'}</h3>
            <span className="na-badge">NO AUTO-TRADE · NOTIFICATION ONLY</span>
          </div>
          <button type="button" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="modal-body" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Row 1: Identity & Priority */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 8 }}>
            <label>
              Alert Name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. BTC 15m BOS + 1h RSI Momentum"
                style={{ width: '100%', marginTop: 4 }}
              />
            </label>
            <label>
              Priority
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as AlertPriority)}
                style={{ width: '100%', marginTop: 4 }}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </label>
          </div>

          {/* Row 2: Target Scope (Single / Multi / Watchlist) */}
          <div
            style={{
              border: 'none',
              boxShadow: 'var(--glass-specular-soft)',
              borderRadius: 5,
              padding: 8,
              background: 'rgba(9, 13, 22, 0.55)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span className="muted mono" style={{ fontSize: 11 }}>TARGET UNIVERSE</span>
              <div style={{ display: 'flex', gap: 4 }}>
                {(['single', 'multi_symbol', 'watchlist'] as AlertTargetMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={targetMode === m ? 'active' : ''}
                    onClick={() => setTargetMode(m)}
                    style={{ fontSize: 11.5, padding: '4px 8px' }}
                  >
                    {m === 'single' ? 'Single Symbol' : m === 'multi_symbol' ? 'Multi-Symbol List' : 'Watchlist Alert'}
                  </button>
                ))}
              </div>
            </div>

            {targetMode === 'single' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 8 }}>
                <label>
                  Symbol
                  <select value={symbol} onChange={(e) => setSymbol(e.target.value)} style={{ width: '100%', marginTop: 3 }}>
                    {symbolPool.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Market
                  <select
                    value={marketType}
                    onChange={(e) => setMarketType(e.target.value as MarketType)}
                    style={{ width: '100%', marginTop: 3 }}
                  >
                    <option value="spot">Binance Spot</option>
                    <option value="usdm">USD-M Futures</option>
                    <option value="coinm">COIN-M Futures</option>
                    <option value="synthetic">Synthetic Demo</option>
                  </select>
                </label>
              </div>
            )}

            {targetMode === 'multi_symbol' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 8 }}>
                <label>
                  Symbols (comma or space separated)
                  <input
                    value={multiInput}
                    onChange={(e) => setMultiInput(e.target.value)}
                    placeholder="BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT"
                    style={{ width: '100%', marginTop: 3, fontFamily: 'var(--font-mono)' }}
                  />
                </label>
                <label>
                  Market
                  <select
                    value={marketType}
                    onChange={(e) => setMarketType(e.target.value as MarketType)}
                    style={{ width: '100%', marginTop: 3 }}
                  >
                    <option value="spot">Binance Spot</option>
                    <option value="usdm">USD-M Futures</option>
                    <option value="coinm">COIN-M Futures</option>
                    <option value="synthetic">Synthetic Demo</option>
                  </select>
                </label>
              </div>
            )}

            {targetMode === 'watchlist' && (
              <label>
                Monitored Watchlist (from Scanner & Watchlists)
                <select
                  value={watchlistId}
                  onChange={(e) => setWatchlistId(e.target.value)}
                  style={{ width: '100%', marginTop: 3 }}
                >
                  {watchlists.map((wl) => (
                    <option key={wl.id} value={wl.id}>
                      {wl.name} ({wl.items.length} instruments)
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {/* Row 3: Condition Logic Tree */}
          {renderConditionNode(rootGroup, [], 0)}

          {/* Readable Rule Preview */}
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 4,
              background: 'rgba(37, 99, 235, 0.08)',
              border: 'none',
              boxShadow: 'var(--glass-specular-soft)',
              fontSize: 12,
            }}
          >
            <span className="muted mono" style={{ marginRight: 8 }}>LOGIC SUMMARY:</span>
            <span className="mono" style={{ color: 'var(--text-primary)' }}>
              {formatConditionTree(rootGroup, symbol)}
            </span>
          </div>

          {/* Row 4: Trigger Frequency, Cooldown & Expiration */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            <label>
              Trigger Mode
              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as AlertFrequencyMode)}
                style={{ width: '100%', marginTop: 4 }}
              >
                <option value="once">Trigger Once</option>
                <option value="every_bar_close">Every Matching Bar</option>
                <option value="cooldown">Cooldown Interval</option>
                <option value="recurring_rearm">Recurring Re-arm</option>
              </select>
            </label>
            <label>
              Cooldown (sec)
              <input
                type="number"
                min={5}
                disabled={frequency === 'once' || frequency === 'every_bar_close'}
                value={cooldownSeconds}
                onChange={(e) => setCooldownSeconds(Number(e.target.value))}
                style={{ width: '100%', marginTop: 4, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}
              />
            </label>
            <label>
              Max Triggers
              <input
                type="number"
                min={1}
                disabled={frequency === 'once'}
                placeholder="Unlimited"
                value={frequency === 'once' ? '1' : maxTriggers}
                onChange={(e) => setMaxTriggers(e.target.value)}
                style={{ width: '100%', marginTop: 4, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}
              />
            </label>
            <label>
              Expires After
              <select
                value={expiresHours}
                onChange={(e) => setExpiresHours(e.target.value)}
                style={{ width: '100%', marginTop: 4 }}
              >
                <option value="0">Never Expires</option>
                <option value="1">1 Hour</option>
                <option value="4">4 Hours</option>
                <option value="24">24 Hours</option>
                <option value="72">3 Days</option>
                <option value="168">7 Days</option>
              </select>
            </label>
          </div>

          {/* Row 5: Delivery Channels + Note */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div style={{ border: 'none', background: 'rgba(255,255,255,0.03)', boxShadow: 'var(--glass-specular-soft)', borderRadius: 4, padding: 8 }}>
              <div className="muted mono" style={{ fontSize: 11, marginBottom: 4 }}>
                NOTIFICATION CHANNELS
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={inApp} onChange={(e) => setInApp(e.target.checked)} />
                  <span>In-App Toast &amp; Notification Centre</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={soundChime} onChange={(e) => setSoundChime(e.target.checked)} />
                  <span>WebAudio Alert Chime</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={browserDesktop} onChange={(e) => setBrowserDesktop(e.target.checked)} />
                  <span>Browser Desktop Popup ({DELIVERY_PROVIDERS.find((p) => p.id === 'browser_desktop')?.statusLabel})</span>
                </label>
                <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                  Email / Telegram / Webhook: Unconfigured (requires server-side relay).
                </div>
              </div>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column' }}>
              Message / Playbook Note
              <textarea
                rows={4}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Reminder, invalidation notes, or confluence checklist..."
                style={{ width: '100%', marginTop: 4, resize: 'vertical' }}
              />
            </label>
          </div>

          {/* Validation Output */}
          {validation.errors.length > 0 && (
            <div
              style={{
                padding: '8px 12px',
                borderRadius: 4,
                background: 'var(--bear-soft)',
                border: 'none',
                boxShadow: 'var(--glass-specular-soft)',
                color: '#FCA5A5',
                fontSize: 12,
              }}
            >
              {validation.errors.map((err) => (
                <div key={err}>• {err}</div>
              ))}
            </div>
          )}

          {validation.warnings.length > 0 && (
            <div
              style={{
                padding: '8px 12px',
                borderRadius: 4,
                background: 'rgba(226,168,86,0.12)',
                border: 'none',
                boxShadow: 'var(--glass-specular-soft)',
                color: '#FDE68A',
                fontSize: 12,
              }}
            >
              {validation.warnings.map((w) => (
                <div key={w}>⚠ {w}</div>
              ))}
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 16px',
            borderTop: '1px solid var(--border)',
          }}
        >
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-insert"
            disabled={!validation.valid}
            onClick={() => {
              if (!validation.valid) return;
              onSave(draftAlert);
              onClose();
            }}
            style={{
              opacity: validation.valid ? 1 : 0.45,
              cursor: validation.valid ? 'pointer' : 'not-allowed',
            }}
          >
            {initialAlert ? 'Update Alert Rule' : 'Activate Alert Rule'}
          </button>
        </div>
      </div>
    </div>
  );
};
