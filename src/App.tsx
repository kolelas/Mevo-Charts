import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BottomDock } from './components/BottomDock';
import { ChartGrid } from './components/ChartGrid';
import { IndicatorModal } from './components/IndicatorModal';
import { LeftRail } from './components/LeftRail';
import { MevoAiDrawer } from './components/MevoAiDrawer';
import { AlertModal, CompareModal, InsertPopover, ShortcutsModal } from './components/Modals';
import { RightDock } from './components/RightDock';
import { SubBar } from './components/SubBar';
import { TopBar } from './components/TopBar';
import { IND_CATALOG } from './engine/indicators';
import { INSTRUMENTS, MarketDataAdapter } from './engine/marketData';
import type {
  AlertItem,
  Bar,
  BottomTab,
  ChartConfig,
  ChartType,
  DrawingObject,
  DrawingTool,
  LayoutCount,
  PaperTrade,
  RightTab,
  SavedWorkspace,
  SyncState,
  Timeframe,
} from './types/mevo';

function makeChart(symbol = 'BTCUSD', tf: Timeframe = '1h', extra: Partial<ChartConfig> = {}): ChartConfig {
  return {
    id: 'c_' + Math.random().toString(36).slice(2, 8),
    symbol,
    tf,
    type: extra.type || 'candle',
    logScale: false,
    autoScale: true,
    viewCount: 110,
    offset: 0,
    compareSym: null,
    indicators: extra.indicators || [
      { uid: 'i1', id: 'ema', period: 20, color: '#2563EB', width: 1.4, visible: true },
      { uid: 'i2', id: 'vwap', period: 0, color: '#60A5FA', width: 1.2, visible: true },
      { uid: 'i3', id: 'rsi', period: 14, color: '#2563EB', width: 1.3, visible: true },
    ],
    drawings: extra.drawings || [],
    tempDraw: null,
    hoverBarIdx: null,
    hoverY: null,
  };
}

export default function App() {
  const adapterRef = useRef<MarketDataAdapter>(new MarketDataAdapter('synthetic'));
  const adapter = adapterRef.current;

  const [feedMode, setFeedMode] = useState<'synthetic' | 'disconnected'>('synthetic');
  const [dataRevision, setDataRevision] = useState(0);

  const [layout, setLayout] = useState<LayoutCount>(1);
  const [charts, setCharts] = useState<ChartConfig[]>(() => [makeChart('BTCUSD', '1h')]);
  const [focusedIdx, setFocusedIdx] = useState<number>(0);

  const [tool, setTool] = useState<DrawingTool>('cursor');
  const [showDrawings, setShowDrawings] = useState<boolean>(true);
  const [showVP, setShowVP] = useState<boolean>(true);
  const [showSessions, setShowSessions] = useState<boolean>(true);
  const [sync, setSync] = useState<SyncState>({
    crosshair: true,
    symbol: false,
    timeframe: false,
    range: false,
    drawings: false,
  });
  const [sharedCrosshair, setSharedCrosshair] = useState<{ ratio: number } | null>(null);

  const [rightTab, setRightTab] = useState<RightTab>('scanner');
  const [bottomTab, setBottomTab] = useState<BottomTab>('depth');
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [bottomCollapsed, setBottomCollapsed] = useState(false);
  const [rightWidth, setRightWidth] = useState(330);
  const [bottomHeight, setBottomHeight] = useState(195);

  const [replay, setReplay] = useState<{ active: boolean; playing: boolean; idx: number; speed: number }>({
    active: false,
    playing: false,
    idx: 180,
    speed: 400,
  });

  const [alerts, setAlerts] = useState<AlertItem[]>([
    { id: 1, sym: 'BTCUSD', cond: 'VWAP Cross', val: 68400, status: 'WATCHING', note: 'Intraday reclaim check', ts: '21:10:04' },
    { id: 2, sym: 'XAUUSD', cond: 'RSI Above', val: 68, status: 'TRIGGERED', note: 'Momentum expansion', ts: '20:42:19' },
    { id: 3, sym: 'USDZAR', cond: 'Price Below', val: 18.1, status: 'WATCHING', note: 'Range support test', ts: '19:55:31' },
  ]);

  const [paperTrades, setPaperTrades] = useState<PaperTrade[]>([
    { id: 1, sym: 'BTCUSD', side: 'LONG', qty: 0.25, entry: 67910, note: 'Sim breakout retest', ts: '18:22' },
  ]);
  const [journalNotes, setJournalNotes] = useState<string>(
    'Initial session plan: Monitor BTCUSD VWAP reclaim and XAUUSD session highs. Note: Using synthetic research adapter for UI verification.'
  );

  const [savedWorkspaces, setSavedWorkspaces] = useState<SavedWorkspace[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('mevo_ws') || 'null');
      if (Array.isArray(saved) && saved.length) return saved;
    } catch {
      // ignore
    }
    return [
      { name: 'Macro Desk (2-Split)', layout: 2, syms: ['BTCUSD', 'XAUUSD'] },
      { name: 'Cross-Asset (4-Grid)', layout: 4, syms: ['BTCUSD', 'ETHUSD', 'XAUUSD', 'USDZAR'] },
    ];
  });

  const [insertOpen, setInsertOpen] = useState(false);
  const [indOpen, setIndOpen] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [aiOpen, setAiOpen] = useState(false);
  const [aiMinimized, setAiMinimized] = useState(false);
  const [externalAiPrompt, setExternalAiPrompt] = useState<string | null>(null);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const insertBtnRef = useRef<HTMLButtonElement>(null);
  const canvasRegistryRef = useRef<Map<string, HTMLCanvasElement>>(new Map());

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2300);
  }, []);

  const registerCanvas = useCallback((chartId: string, canvas: HTMLCanvasElement | null) => {
    if (canvas) canvasRegistryRef.current.set(chartId, canvas);
    else canvasRegistryRef.current.delete(chartId);
  }, []);

  const safeFocusedIdx = focusedIdx < layout ? focusedIdx : 0;
  const activeChart = charts[safeFocusedIdx] || charts[0];

  const getDisplayBars = useCallback(
    (chart: ChartConfig): Bar[] => {
      const full = adapter.getBars(chart.symbol, chart.tf, 260);
      if (replay.active && full.length) {
        const end = Math.max(20, Math.min(full.length, replay.idx));
        return full.slice(0, end);
      }
      return full;
    },
    [adapter, replay.active, replay.idx, feedMode, dataRevision]
  );

  const activeBars = useMemo(() => getDisplayBars(activeChart), [getDisplayBars, activeChart]);
  const totalReplayBars = useMemo(
    () => adapter.getBars(activeChart.symbol, activeChart.tf, 260).length,
    [adapter, activeChart.symbol, activeChart.tf, feedMode, dataRevision]
  );

  // Replay timer
  useEffect(() => {
    if (!replay.active || !replay.playing) return;
    const timer = window.setInterval(() => {
      setReplay((prev) => {
        if (prev.idx < totalReplayBars) return { ...prev, idx: prev.idx + 1 };
        showToast('Replay reached latest bar');
        return { ...prev, playing: false };
      });
    }, replay.speed);
    return () => window.clearInterval(timer);
  }, [replay.active, replay.playing, replay.speed, totalReplayBars, showToast]);

  // Panel resizers
  const dragModeRef = useRef<'right' | 'bottom' | null>(null);
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (dragModeRef.current === 'right') {
        setRightWidth(Math.max(240, Math.min(540, window.innerWidth - e.clientX)));
      } else if (dragModeRef.current === 'bottom') {
        setBottomHeight(Math.max(90, Math.min(380, window.innerHeight - e.clientY)));
      }
    };
    const onUp = () => {
      dragModeRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  // Close insert popover on outside click
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (insertBtnRef.current && insertBtnRef.current.contains(e.target as Node)) return;
      setInsertOpen(false);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag && ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      if (e.key === 'Escape') {
        setTool('cursor');
        setInsertOpen(false);
        setIndOpen(false);
        setAlertOpen(false);
        setCompareOpen(false);
        setShortcutsOpen(false);
      } else if (e.altKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setInsertOpen((v) => !v);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setCharts((prev) =>
          prev.map((c, i) => (i === safeFocusedIdx ? { ...c, drawings: c.drawings.slice(0, -1) } : c))
        );
      } else if (e.key === '?') {
        setShortcutsOpen((v) => !v);
      } else if (e.key === ' ' && replay.active) {
        e.preventDefault();
        setReplay((prev) => ({ ...prev, playing: !prev.playing }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [safeFocusedIdx, replay.active]);

  const ensureChartsForLayout = (nextLayout: LayoutCount, current: ChartConfig[]) => {
    const copy = current.slice();
    const baseTf = copy[safeFocusedIdx]?.tf || '1h';
    while (copy.length < nextLayout) {
      const nextInst = INSTRUMENTS[copy.length % INSTRUMENTS.length];
      copy.push(makeChart(nextInst.symbol, baseTf));
    }
    return copy;
  };

  const handleLayoutChange = (nextLayout: LayoutCount) => {
    setCharts((prev) => ensureChartsForLayout(nextLayout, prev));
    setLayout(nextLayout);
    if (focusedIdx >= nextLayout) setFocusedIdx(0);
    showToast(`Switched to ${nextLayout}-chart layout`);
  };

  const handleAddChart = () => {
    const nextLayout: LayoutCount =
      layout === 1 ? 2 : layout === 2 ? 4 : layout === 4 ? 6 : 8;
    setCharts((prev) => {
      const nextInst = INSTRUMENTS[prev.length % INSTRUMENTS.length];
      const added = [...prev, makeChart(nextInst.symbol, activeChart.tf)];
      return ensureChartsForLayout(nextLayout, added);
    });
    setLayout(nextLayout);
  };

  const handleDuplicateChart = (idx: number) => {
    const src = charts[idx];
    if (!src) return;
    const nextLayout: LayoutCount =
      layout < 8 ? (layout === 1 ? 2 : layout === 2 ? 4 : layout === 4 ? 6 : 8) : 8;
    const dup = makeChart(src.symbol, src.tf, {
      type: src.type,
      indicators: JSON.parse(JSON.stringify(src.indicators)),
    });
    setCharts((prev) => {
      const next = prev.slice();
      next.splice(idx + 1, 0, dup);
      return ensureChartsForLayout(nextLayout, next);
    });
    setLayout(nextLayout);
    setFocusedIdx(idx + 1);
    showToast(`Duplicated ${src.symbol}`);
  };

  const handleCloseChart = (idx: number) => {
    if (layout <= 1) return;
    setCharts((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      const sizes: LayoutCount[] = [8, 6, 4, 2, 1];
      const nl = sizes.find((s) => s <= next.length) || 1;
      setLayout(nl);
      return next;
    });
    setFocusedIdx(Math.max(0, idx - 1));
  };

  const handleSymbolChange = (sym: string) => {
    setCharts((prev) =>
      prev.map((c, i) => (sync.symbol || i === safeFocusedIdx ? { ...c, symbol: sym } : c))
    );
  };

  const handleTfChange = (tf: Timeframe) => {
    setCharts((prev) =>
      prev.map((c, i) => (sync.timeframe || i === safeFocusedIdx ? { ...c, tf } : c))
    );
  };

  const handleTypeChange = (type: ChartType) => {
    setCharts((prev) => prev.map((c, i) => (i === safeFocusedIdx ? { ...c, type } : c)));
  };

  const handlePanZoom = useCallback((idx: number, updates: Partial<ChartConfig>, applySyncRange = false) => {
    setCharts((prev) =>
      prev.map((c, i) => (applySyncRange || i === idx ? { ...c, ...updates } : c))
    );
  }, []);

  const handleHoverBarChange = useCallback((idx: number, barIdx: number | null, hoverY: number | null) => {
    setCharts((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, hoverBarIdx: barIdx, hoverY } : c))
    );
  }, []);

  const handleAddDrawing = useCallback(
    (idx: number, d: DrawingObject, resetTool: boolean) => {
      const targetSym = charts[idx]?.symbol;
      setCharts((prev) =>
        prev.map((c, i) => {
          if (sync.drawings ? c.symbol === targetSym : i === idx) {
            return { ...c, drawings: [...c.drawings, { ...d }] };
          }
          return c;
        })
      );
      if (resetTool) setTool('cursor');
      showToast(`Added ${d.tool.toUpperCase()} drawing`);
    },
    [charts, sync.drawings, showToast]
  );

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = String(ev.target?.result || '').trim();
        let imported: Bar[] = [];
        if (text.startsWith('[')) {
          const parsed = JSON.parse(text) as Record<string, unknown>[];
          imported = parsed.map((x) => ({
            t: Number(x.t || Date.parse(String(x.date || x.time || ''))),
            o: Number(x.o ?? x.open),
            h: Number(x.h ?? x.high),
            l: Number(x.l ?? x.low),
            c: Number(x.c ?? x.close),
            v: Number(x.v ?? x.volume ?? 0),
            buyVol: 0,
            sellVol: 0,
            delta: 0,
          }));
        } else {
          const lines = text.split(/\r?\n/).filter(Boolean).slice(1);
          imported = lines
            .map((ln, idx) => {
              const p = ln.split(',');
              return {
                t: Date.parse(p[0]) || Date.now() - (lines.length - idx) * 3600e3,
                o: +p[1],
                h: +p[2],
                l: +p[3],
                c: +p[4],
                v: +(p[5] || 0),
                buyVol: 0,
                sellVol: 0,
                delta: 0,
              };
            })
            .filter((b) => !Number.isNaN(b.c));
        }
        if (!imported.length) throw new Error('No valid OHLC rows');
        adapter.mode = 'synthetic';
        setFeedMode('synthetic');
        adapter.customSeries[activeChart.symbol] = imported;
        setDataRevision((r) => r + 1);
        showToast(`Imported ${imported.length} OHLC bars into ${activeChart.symbol}`);
      } catch {
        showToast('Import failed: expected time,open,high,low,close,volume CSV or JSON');
      }
    };
    reader.readAsText(file);
  };

  const handleToggleFeed = () => {
    const nextMode = feedMode === 'synthetic' ? 'disconnected' : 'synthetic';
    adapter.mode = nextMode;
    setFeedMode(nextMode);
    showToast(
      nextMode === 'synthetic'
        ? 'Switched to Synthetic Research Adapter'
        : 'Feed disconnected — displaying N/A rather than fabricated data'
    );
  };

  const handleSaveWorkspace = () => {
    const name = `Workspace (${layout}× ${activeChart.symbol})`;
    const ws: SavedWorkspace = {
      name,
      layout,
      syms: charts.slice(0, layout).map((c) => c.symbol),
    };
    setSavedWorkspaces((prev) => {
      const next = [ws, ...prev];
      try {
        localStorage.setItem('mevo_ws', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    showToast(`Saved "${name}"`);
  };

  const handleSnapshot = () => {
    const canvas = canvasRegistryRef.current.get(activeChart.id);
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `MEVO_${activeChart.symbol}_${activeChart.tf}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('Snapshot exported as PNG');
  };

  return (
    <div className="mevo-app">
      <TopBar
        activeSymbol={activeChart.symbol}
        feedMode={feedMode}
        replayActive={replay.active}
        bottomCollapsed={bottomCollapsed}
        rightCollapsed={rightCollapsed}
        aiOpen={aiOpen}
        insertOpen={insertOpen}
        insertBtnRef={insertBtnRef}
        onSymbolChange={handleSymbolChange}
        onToggleInsert={() => setInsertOpen((v) => !v)}
        onOpenIndicators={() => setIndOpen(true)}
        onToggleReplay={() => {
          setReplay((prev) => {
            const nextActive = !prev.active;
            showToast(nextActive ? 'Replay Mode enabled' : 'Replay Mode exited');
            return { ...prev, active: nextActive, playing: false, idx: nextActive ? 160 : prev.idx };
          });
        }}
        onImportFile={handleImportFile}
        onToggleFeed={handleToggleFeed}
        onSaveWorkspace={handleSaveWorkspace}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onToggleBottom={() => setBottomCollapsed((v) => !v)}
        onToggleAi={() => {
          setAiOpen((v) => !v);
          setAiMinimized(false);
        }}
        onToggleRight={() => setRightCollapsed((v) => !v)}
      />

      <SubBar
        activeTf={activeChart.tf}
        chartType={activeChart.type}
        logScale={activeChart.logScale}
        autoScale={activeChart.autoScale}
        showVP={showVP}
        showSessions={showSessions}
        sync={sync}
        onTfChange={handleTfChange}
        onTypeChange={handleTypeChange}
        onToggleLog={() =>
          setCharts((prev) =>
            prev.map((c, i) => (i === safeFocusedIdx ? { ...c, logScale: !c.logScale } : c))
          )
        }
        onResetAutoScale={() =>
          setCharts((prev) =>
            prev.map((c, i) =>
              i === safeFocusedIdx ? { ...c, autoScale: true, scaleMult: 1, offset: 0 } : c
            )
          )
        }
        onToggleVP={() => setShowVP((v) => !v)}
        onToggleSessions={() => setShowSessions((v) => !v)}
        onToggleSync={(k) => setSync((prev) => ({ ...prev, [k]: !prev[k] }))}
      />

      <div className="mevo-workspace">
        <LeftRail
          tool={tool}
          showDrawings={showDrawings}
          onSelectTool={setTool}
          onToggleDrawVis={() => {
            setShowDrawings((v) => {
              showToast(`Drawings ${!v ? 'shown' : 'hidden'}`);
              return !v;
            });
          }}
          onUndoDraw={() =>
            setCharts((prev) =>
              prev.map((c, i) => (i === safeFocusedIdx ? { ...c, drawings: c.drawings.slice(0, -1) } : c))
            )
          }
          onClearDraw={() => {
            setCharts((prev) => prev.map((c, i) => (i === safeFocusedIdx ? { ...c, drawings: [] } : c)));
            showToast('Cleared drawings on active chart');
          }}
          onSnapshot={handleSnapshot}
        />

        <div className="mevo-center-col">
          <ChartGrid
            layout={layout}
            charts={charts}
            focusedIdx={safeFocusedIdx}
            adapter={adapter}
            getDisplayBars={getDisplayBars}
            tool={tool}
            showDrawings={showDrawings}
            showVP={showVP}
            showSessions={showSessions}
            sync={sync}
            sharedCrosshair={sharedCrosshair}
            renderNonce={dataRevision}
            registerCanvas={registerCanvas}
            onFocus={setFocusedIdx}
            onOpenIndicators={(idx) => {
              setFocusedIdx(idx);
              setIndOpen(true);
            }}
            onDuplicate={handleDuplicateChart}
            onClose={handleCloseChart}
            onHoverBarChange={handleHoverBarChange}
            onSharedCrosshair={setSharedCrosshair}
            onPanZoom={handlePanZoom}
            onAddDrawing={handleAddDrawing}
          />

          <div className={`mevo-replay-bar ${replay.active ? 'show' : ''}`}>
            <span className="brass mono" style={{ fontSize: 10, fontWeight: 700 }}>
              REPLAY MODE
            </span>
            <button
              onClick={() =>
                setReplay((prev) => ({ ...prev, playing: false, idx: Math.max(25, prev.idx - 1) }))
              }
            >
              ◀ Step
            </button>
            <button
              className="active"
              onClick={() => setReplay((prev) => ({ ...prev, playing: !prev.playing }))}
            >
              {replay.playing ? '❚❚ Pause' : '▶ Play'}
            </button>
            <button
              onClick={() =>
                setReplay((prev) => ({ ...prev, playing: false, idx: Math.min(totalReplayBars, prev.idx + 1) }))
              }
            >
              Step ▶
            </button>
            <select
              value={replay.speed}
              onChange={(e) => setReplay((prev) => ({ ...prev, speed: Number(e.target.value) }))}
            >
              <option value={800}>0.5× Speed</option>
              <option value={400}>1× Speed</option>
              <option value={180}>2× Speed</option>
              <option value={80}>5× Speed</option>
            </select>
            <span className="mono muted" style={{ fontSize: 10 }}>
              Bar {Math.min(replay.idx, totalReplayBars)} / {totalReplayBars}
            </span>
            <button
              onClick={() => setReplay((prev) => ({ ...prev, active: false, playing: false }))}
              style={{ borderColor: 'var(--bear)', color: 'var(--bear)' }}
            >
              Exit Replay
            </button>
          </div>

          <div className="resizer-h" onMouseDown={() => (dragModeRef.current = 'bottom')} />

          <BottomDock
            collapsed={bottomCollapsed}
            height={bottomHeight}
            activeTab={bottomTab}
            chart={activeChart}
            bars={activeBars}
            adapter={adapter}
            alerts={alerts}
            onTabChange={setBottomTab}
            onCreateAlert={() => setAlertOpen(true)}
            onDeleteAlert={(idx) => setAlerts((prev) => prev.filter((_, i) => i !== idx))}
          />
        </div>

        <div className="resizer-v" onMouseDown={() => (dragModeRef.current = 'right')} />

        <RightDock
          collapsed={rightCollapsed}
          width={rightWidth}
          activeTab={rightTab}
          chart={activeChart}
          bars={activeBars}
          adapter={adapter}
          paperTrades={paperTrades}
          journalNotes={journalNotes}
          onTabChange={setRightTab}
          onSelectSymbol={handleSymbolChange}
          onDeleteDrawing={(drawIdx) =>
            setCharts((prev) =>
              prev.map((c, i) =>
                i === safeFocusedIdx
                  ? { ...c, drawings: c.drawings.filter((_, di) => di !== drawIdx) }
                  : c
              )
            )
          }
          onEditDrawingText={(drawIdx, newText) =>
            setCharts((prev) =>
              prev.map((c, i) =>
                i === safeFocusedIdx
                  ? {
                      ...c,
                      drawings: c.drawings.map((d, di) =>
                        di === drawIdx ? { ...d, text: newText } : d
                      ),
                    }
                  : c
              )
            )
          }
          onAddPaperTrade={(side, qty, note) => {
            const curPx = activeBars[activeBars.length - 1]?.c;
            if (!curPx) {
              showToast('Feed unavailable — cannot price simulation');
              return;
            }
            setPaperTrades((prev) => [
              {
                id: Date.now(),
                sym: activeChart.symbol,
                side,
                qty,
                entry: curPx,
                note,
                ts: new Date().toISOString().slice(11, 16),
              },
              ...prev,
            ]);
            showToast(`Logged ${side} ${qty} ${activeChart.symbol} (Paper Sim)`);
          }}
          onClosePaperTrade={(idx) => setPaperTrades((prev) => prev.filter((_, i) => i !== idx))}
          onUpdateJournal={setJournalNotes}
        />

        <MevoAiDrawer
          open={aiOpen}
          minimized={aiMinimized}
          chart={activeChart}
          bars={activeBars}
          adapter={adapter}
          rightTab={rightTab}
          externalPrompt={externalAiPrompt}
          onConsumeExternalPrompt={() => setExternalAiPrompt(null)}
          onClose={() => {
            setAiOpen(false);
            setAiMinimized(false);
          }}
          onMinimize={() => {
            setAiOpen(false);
            setAiMinimized(true);
          }}
          onRestore={() => {
            setAiOpen(true);
            setAiMinimized(false);
          }}
          onJumpSymbol={(sym) => {
            handleSymbolChange(sym);
            showToast(`Focused ${sym}`);
          }}
          onApproveAlert={(sym, price) => {
            setAlerts((prev) => [
              {
                id: Date.now(),
                sym,
                cond: 'Price Above',
                val: price,
                status: 'WATCHING',
                note: 'Approved via MEVO AI',
                ts: new Date().toISOString().slice(11, 19),
              },
              ...prev,
            ]);
            showToast('Simulated action completed (no live broker order)');
          }}
          onToast={showToast}
        />
      </div>

      <InsertPopover
        open={insertOpen}
        anchorRect={insertBtnRef.current?.getBoundingClientRect() || null}
        savedWorkspaces={savedWorkspaces}
        onClose={() => setInsertOpen(false)}
        onSelectLayout={handleLayoutChange}
        onAddChart={handleAddChart}
        onDuplicateChart={() => handleDuplicateChart(safeFocusedIdx)}
        onOpenCompare={() => setCompareOpen(true)}
        onSplitWorkspace={() => handleLayoutChange(2)}
        onLoadWorkspace={(ws) => {
          setCharts(ws.syms.map((s) => makeChart(s, '1h')));
          setLayout(ws.layout);
          setFocusedIdx(0);
          showToast(`Loaded "${ws.name}"`);
        }}
      />

      <IndicatorModal
        open={indOpen}
        chart={activeChart}
        onClose={() => setIndOpen(false)}
        onAddIndicator={(indId, keepOpen) => {
          const m = IND_CATALOG.find((x) => x.id === indId);
          if (!m) return;
          setCharts((prev) =>
            prev.map((c, i) =>
              i === safeFocusedIdx
                ? {
                    ...c,
                    indicators: [
                      ...c.indicators,
                      {
                        uid: 'i_' + Date.now() + Math.random().toString(36).slice(2, 5),
                        id: m.id,
                        period: m.period,
                        color: m.color,
                        width: 1.3,
                        visible: true,
                      },
                    ],
                  }
                : c
            )
          );
          showToast(`Added ${m.name} to ${activeChart.symbol}`);
          if (!keepOpen) setIndOpen(false);
        }}
        onUpdateIndicators={(nextInds) =>
          setCharts((prev) =>
            prev.map((c, i) => (i === safeFocusedIdx ? { ...c, indicators: nextInds } : c))
          )
        }
        onApplyTemplate={(tpl) => {
          const next =
            tpl === 'trend'
              ? [
                  { uid: 't1', id: 'ema', period: 20, color: '#2563EB', width: 1.4, visible: true },
                  { uid: 't2', id: 'sma', period: 50, color: '#7FA8D9', width: 1.3, visible: true },
                  { uid: 't3', id: 'macd', period: 12, color: '#2EC4B6', width: 1.3, visible: true },
                ]
              : tpl === 'vol'
                ? [
                    { uid: 'v1', id: 'bb', period: 20, color: '#6380A6', width: 1.2, visible: true },
                    { uid: 'v2', id: 'vwap', period: 0, color: '#60A5FA', width: 1.2, visible: true },
                    { uid: 'v3', id: 'atr', period: 14, color: '#B48EAD', width: 1.3, visible: true },
                  ]
                : [
                    { uid: 'f1', id: 'vwap', period: 0, color: '#60A5FA', width: 1.3, visible: true },
                    { uid: 'f2', id: 'obv', period: 0, color: '#2EC4B6', width: 1.3, visible: true },
                    { uid: 'f3', id: 'mfi', period: 14, color: '#E05A5A', width: 1.3, visible: true },
                  ];
          setCharts((prev) =>
            prev.map((c, i) => (i === safeFocusedIdx ? { ...c, indicators: next } : c))
          );
          showToast(`Applied ${tpl.toUpperCase()} template`);
        }}
        onAddCustomScript={(base, period, name) => {
          setCharts((prev) =>
            prev.map((c, i) =>
              i === safeFocusedIdx
                ? {
                    ...c,
                    indicators: [
                      ...c.indicators,
                      { uid: 'cs_' + Date.now(), id: base, period, color: '#60A5FA', width: 1.5, visible: true },
                    ],
                  }
                : c
            )
          );
          showToast(`Added "${name}"`);
        }}
        onAskAi={(indFullName) => {
          setIndOpen(false);
          setAiOpen(true);
          setAiMinimized(false);
          setExternalAiPrompt(`Explain ${indFullName} indicator`);
        }}
      />

      <AlertModal
        open={alertOpen}
        defaultSymbol={activeChart.symbol}
        defaultPrice={activeBars[activeBars.length - 1]?.c ?? null}
        onClose={() => setAlertOpen(false)}
        onSave={(sym, cond, val, note) => {
          setAlerts((prev) => [
            {
              id: Date.now(),
              sym,
              cond,
              val,
              status: 'WATCHING',
              note,
              ts: new Date().toISOString().slice(11, 19),
            },
            ...prev,
          ]);
          setBottomTab('alerts');
          setBottomCollapsed(false);
          showToast('Alert created');
        }}
      />

      <CompareModal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        onApply={(sym) => {
          setCharts((prev) =>
            prev.map((c, i) => (i === safeFocusedIdx ? { ...c, compareSym: sym } : c))
          );
          showToast(sym ? `Comparing ${sym}` : 'Cleared comparison overlay');
        }}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {toastMsg && <div className="mevo-toast">{toastMsg}</div>}
    </div>
  );
}
