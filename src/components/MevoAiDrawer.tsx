import React, { useEffect, useMemo, useRef, useState } from 'react';
import { calcATR, calcEMA, calcRSI } from '../engine/indicators';
import { fmtPx, instOf, INSTRUMENTS, MarketDataAdapter } from '../engine/marketData';
import type { AiAttachment, AiConversation, AiMessage, Bar, ChartConfig, ConnectedAiModel, RightTab } from '../types/mevo';

interface MevoAiDrawerProps {
  open: boolean;
  minimized: boolean;
  chart: ChartConfig;
  bars: Bar[];
  adapter: MarketDataAdapter;
  rightTab: RightTab;
  externalPrompt: string | null;
  onConsumeExternalPrompt: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onRestore: () => void;
  onJumpSymbol: (sym: string) => void;
  onApproveAlert: (sym: string, price: number) => void;
  onToast: (msg: string) => void;
}

function formatMessageText(text: string): React.ReactNode {
  const lines = text.split('\n');
  return lines.map((line, li) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return (
      <React.Fragment key={li}>
        {parts.map((part, pi) =>
          part.startsWith('**') && part.endsWith('**') ? (
            <strong key={pi}>{part.slice(2, -2)}</strong>
          ) : (
            <React.Fragment key={pi}>{part}</React.Fragment>
          )
        )}
        {li < lines.length - 1 && <br />}
      </React.Fragment>
    );
  });
}

function extractEntities(text: string): string[] {
  const hits: string[] = [];
  INSTRUMENTS.forEach((i) => {
    if (text.includes(i.symbol) && !hits.includes(i.symbol)) hits.push(i.symbol);
  });
  return hits;
}

export const MevoAiDrawer: React.FC<MevoAiDrawerProps> = ({
  open,
  minimized,
  chart,
  bars,
  adapter,
  rightTab,
  externalPrompt,
  onConsumeExternalPrompt,
  onClose,
  onMinimize,
  onRestore,
  onJumpSymbol,
  onApproveAlert,
  onToast,
}) => {
  const [authed, setAuthed] = useState(false);
  const [role, setRole] = useState<'analyst' | 'operator'>('analyst');
  const [autoSync, setAutoSync] = useState(true);
  const [detailMode, setDetailMode] = useState<'summary' | 'full'>('summary');
  const [streaming, setStreaming] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [histSearch, setHistSearch] = useState('');
  const [editingHistId, setEditingHistId] = useState<string | null>(null);
  const [editHistTitle, setEditHistTitle] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<AiAttachment | null>(null);
  const [inputVal, setInputVal] = useState('');
  const [showMoreChips, setShowMoreChips] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [connectedModels, setConnectedModels] = useState<ConnectedAiModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    try {
      return localStorage.getItem('mevo_ai_model') || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [listening, setListening] = useState(false);

  const [conversations, setConversations] = useState<AiConversation[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('mevo_ai_convs') || 'null');
      if (Array.isArray(saved) && saved.length) return saved;
    } catch {
      // ignore
    }
    const ts = new Date().toISOString().slice(11, 16);
    return [
      {
        id: 'conv_' + Date.now(),
        title: `${chart.symbol} (${chart.tf}) Briefing`,
        symbol: chart.symbol,
        updatedAt: ts,
        messages: [
          {
            id: 'welcome',
            role: 'assistant',
            status: 'complete',
            text: `MEVO AI is attached to ${chart.symbol} (${chart.tf}). I strictly separate observed chart/adapter data from analytical interpretations and never fabricate live prices or broker executions.`,
            timestamp: ts,
          },
        ],
      },
    ];
  });
  const [activeConvId, setActiveConvId] = useState<string | null>(() => conversations[0]?.id || null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const lastCtxKeyRef = useRef<string>('');
  const msgEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modeAnchorRef = useRef<HTMLDivElement>(null);

  const activeConv = conversations.find((c) => c.id === activeConvId) || conversations[0];

  const fetchConnectedModels = async (refresh = false) => {
    setModelsLoading(true);
    try {
      const res = await fetch(`/api/ai/models${refresh ? '?refresh=1' : ''}`);
      const data = (await res.json()) as {
        models?: ConnectedAiModel[];
        error?: string | null;
      };
      const list = Array.isArray(data.models) ? data.models.filter((m) => m.connected) : [];
      setConnectedModels(list);
      setModelsError(data.error || null);
      setSelectedModelId((prev) => {
        if (prev === 'auto') return 'auto';
        return list.some((m) => m.id === prev) ? prev : 'auto';
      });
    } catch {
      setConnectedModels([]);
      setModelsError('Unable to reach AI model registry on server.');
    } finally {
      setModelsLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void fetchConnectedModels(false);
    }
  }, [open]);

  useEffect(() => {
    try {
      localStorage.setItem('mevo_ai_model', selectedModelId);
    } catch {
      // ignore
    }
  }, [selectedModelId]);

  useEffect(() => {
    if (!modeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (modeAnchorRef.current && !modeAnchorRef.current.contains(e.target as Node)) {
        setModeOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [modeOpen]);

  useEffect(() => {
    try {
      localStorage.setItem('mevo_ai_convs', JSON.stringify(conversations.slice(0, 30)));
    } catch {
      // ignore
    }
  }, [conversations]);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConv?.messages.length, streaming]);

  // Auto-sync context briefing when authenticated & switching symbols/timeframes
  useEffect(() => {
    const key = `${chart.symbol}|${chart.tf}|${rightTab}`;
    if (open && autoSync && authed && lastCtxKeyRef.current && lastCtxKeyRef.current !== key && activeConv) {
      const closes = bars.map((b) => b.c);
      const last = bars[bars.length - 1];
      let summary = `No OHLC data available for ${chart.symbol} (${chart.tf}) — active adapter is disconnected.`;
      let full = `${summary} Reconnect the research adapter or import a CSV/JSON file to run analysis.`;
      if (bars.length && last) {
        const slice = bars.slice(-30);
        const hi = Math.max(...slice.map((b) => b.h));
        const lo = Math.min(...slice.map((b) => b.l));
        const ema20 = calcEMA(closes, 20).slice(-1)[0];
        const rsi14 = calcRSI(closes, 14).slice(-1)[0];
        const pos = ((last.c - lo) / (hi - lo || 1)) * 100;
        summary = `${chart.symbol} (${chart.tf}): Close ${fmtPx(last.c, chart.symbol)} · EMA20 ${fmtPx(
          ema20,
          chart.symbol
        )} · RSI14 ${rsi14 != null ? rsi14.toFixed(1) : 'N/A'} (${pos.toFixed(0)}% of 30-bar range).`;
        full = `${summary}\n\n30-bar range spans ${fmtPx(lo, chart.symbol)} to ${fmtPx(hi, chart.symbol)} (${(
          ((hi - lo) / (lo || 1)) *
          100
        ).toFixed(2)}%). Last close is ${last.c >= (ema20 ?? last.c) ? 'above' : 'below'} the 20-EMA, indicating ${
          last.c >= (ema20 ?? last.c) ? 'bullish' : 'bearish'
        } short-term drift. Active indicators: ${
          chart.indicators
            .filter((i) => i.visible)
            .map((i) => i.id.toUpperCase())
            .join(', ') || 'None'
        }.`;
      }
      const ctxMsg: AiMessage = {
        id: 'ctx_' + Date.now(),
        role: 'assistant',
        isContext: true,
        status: 'complete',
        label: `${chart.symbol} › ${chart.tf}`,
        summaryText: summary,
        fullText: full,
        displayMode: detailMode,
        text: detailMode === 'full' ? full : summary,
        timestamp: new Date().toISOString().slice(11, 16),
      };
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConv.id ? { ...c, messages: [...c.messages, ctxMsg] } : c))
      );
    }
    lastCtxKeyRef.current = key;
  }, [chart.symbol, chart.tf, rightTab, open, autoSync, authed]);

  const stopStream = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setStreaming(false);
    if (!activeConv) return;
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== activeConv.id) return c;
        const msgs = c.messages.map((m, idx) =>
          idx === c.messages.length - 1 && m.streaming
            ? { ...m, streaming: false, toolUsed: null, status: 'interrupted' as const }
            : m
        );
        return { ...c, messages: msgs };
      })
    );
  };

  const buildChartTelemetry = (): string => {
    const meta = adapter.getMeta(chart.symbol);
    const activeInds =
      chart.indicators
        .filter((i) => i.visible)
        .map((i) => `${i.id.toUpperCase()}(${i.period || 'auto'})`)
        .join(', ') || 'None';

    if (!bars.length) {
      return `Symbol: ${chart.symbol} | Timeframe: ${chart.tf} | Chart Mode: ${chart.type} | Dock Tab: ${rightTab} | Feed Status: ${meta.status} (DISCONNECTED / NO OHLC BARS AVAILABLE) | Active Indicators: ${activeInds}`;
    }

    const closes = bars.map((b) => b.c);
    const last = bars[bars.length - 1];
    const slice30 = bars.slice(-30);
    const win40 = bars.slice(-40);
    const ema20 = calcEMA(closes, 20).slice(-1)[0];
    const ema50 = calcEMA(closes, 50).slice(-1)[0];
    const rsi14 = calcRSI(closes, 14).slice(-1)[0];
    const atr14 = calcATR(bars, 14).slice(-1)[0];
    const hi30 = Math.max(...slice30.map((b) => b.h));
    const lo30 = Math.min(...slice30.map((b) => b.l));
    const avgVol = slice30.reduce((s, b) => s + b.v, 0) / slice30.length;
    const rngPct = ((hi30 - lo30) / (lo30 || 1)) * 100;

    const hi40 = Math.max(...win40.map((b) => b.h));
    const lo40 = Math.min(...win40.map((b) => b.l));
    const rets = win40.slice(1).map((b, i) => (b.c - win40[i].c) / (win40[i].c || 1));
    const meanR = rets.reduce((s, r) => s + r, 0) / (rets.length || 1);
    const sigma = Math.sqrt(rets.reduce((s, r) => s + Math.pow(r - meanR, 2), 0) / (rets.length || 1)) * 100;
    const cvd20 = bars.slice(-20).reduce((s, b) => s + (b.delta || 0), 0);

    const swingHighs: number[] = [];
    const swingLows: number[] = [];
    for (let i = 2; i < win40.length - 2; i++) {
      if (win40[i].h > win40[i - 1].h && win40[i].h > win40[i - 2].h && win40[i].h > win40[i + 1].h && win40[i].h > win40[i + 2].h)
        swingHighs.push(win40[i].h);
      if (win40[i].l < win40[i - 1].l && win40[i].l < win40[i - 2].l && win40[i].l < win40[i + 1].l && win40[i].l < win40[i + 2].l)
        swingLows.push(win40[i].l);
    }
    const lastSH = swingHighs[swingHighs.length - 1];
    const lastSL = swingLows[swingLows.length - 1];
    const bos =
      lastSH && last.c > lastSH
        ? `Bullish BOS above ${fmtPx(lastSH, chart.symbol)}`
        : lastSL && last.c < lastSL
          ? `Bearish BOS below ${fmtPx(lastSL, chart.symbol)}`
          : 'Inside prior swing structure';

    const bins = 20;
    const vp = new Array(bins).fill(0);
    win40.forEach((b) => {
      const idx = Math.max(0, Math.min(bins - 1, Math.floor(((b.c - lo40) / (hi40 - lo40 || 1)) * bins)));
      vp[idx] += b.v;
    });
    const pocIdx = vp.indexOf(Math.max(...vp));
    const pocPx = lo40 + ((pocIdx + 0.5) / bins) * (hi40 - lo40);
    const bullBars40 = win40.filter((b) => b.c >= b.o).length;

    return [
      `Symbol: ${chart.symbol} (${instOf(chart.symbol).name}) | Timeframe: ${chart.tf} | Chart Mode: ${chart.type} | Dock Tab: ${rightTab}`,
      `Feed: ${meta.provider} (${meta.status}) | Bars Loaded: ${bars.length} | Active Indicators: ${activeInds}`,
      `Last Bar OHLCV: O=${fmtPx(last.o, chart.symbol)} H=${fmtPx(last.h, chart.symbol)} L=${fmtPx(last.l, chart.symbol)} C=${fmtPx(last.c, chart.symbol)} Vol=${last.v.toLocaleString()} (30-bar avg ${Math.round(avgVol).toLocaleString()})`,
      `Indicators: EMA20=${fmtPx(ema20, chart.symbol)}, EMA50=${fmtPx(ema50, chart.symbol)}, RSI14=${rsi14 != null ? rsi14.toFixed(1) : 'N/A'}, ATR14=${fmtPx(atr14, chart.symbol)}`,
      `30-Bar Range: ${fmtPx(lo30, chart.symbol)} – ${fmtPx(hi30, chart.symbol)} (${rngPct.toFixed(2)}%)`,
      `40-Bar Structure: ${bos} | Range: ${fmtPx(lo40, chart.symbol)} – ${fmtPx(hi40, chart.symbol)} | Bull Bars: ${bullBars40}/${win40.length}`,
      `Order Flow & Risk: 20-Bar CVD=${cvd20 >= 0 ? '+' : ''}${cvd20} | POC=${fmtPx(pocPx, chart.symbol)} | Bar Sigma=${sigma.toFixed(2)}%`,
    ].join('\n');
  };

  const sendPrompt = async (promptText: string) => {
    const q = promptText.trim();
    if (!q || streaming || !activeConv) return;

    const targetConvId = activeConv.id;
    const ts = new Date().toISOString().slice(11, 16);
    const wantsAction = /alert|notify|propose|watch/i.test(q) && bars.length > 0;
    const lb = bars[bars.length - 1];
    const proposedAction = wantsAction
      ? {
          type: 'alert' as const,
          title: `Create Price Alert · ${chart.symbol}`,
          status: 'Pending Approval' as const,
          price: Number((lb.c * 1.005).toFixed(instOf(chart.symbol).dec)),
          rationale: `Set a watch level +0.5% above last observed close (${fmtPx(lb.c, chart.symbol)}).`,
          guard: 'Local terminal mutation only',
        }
      : null;

    const currentAttachment = attachment;
    const priorHistory = activeConv.messages
      .filter((m) => !m.isContext && !m.id.startsWith('welcome') && m.status !== 'error' && m.text.trim().length > 0)
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    const uMsg: AiMessage = {
      id: 'u_' + Date.now(),
      role: 'user',
      text: q + (currentAttachment ? ` [Attached: ${currentAttachment.name}]` : ''),
      timestamp: ts,
      status: 'complete',
    };
    const aMsgId = 'a_' + (Date.now() + 1);
    const requestedModel = selectedModelId || 'auto';

    const aMsg: AiMessage = {
      id: aMsgId,
      role: 'assistant',
      text: '',
      streaming: true,
      toolUsed: bars.length ? `chart_ohlc(${chart.symbol}, ${chart.tf})` : 'adapter_status',
      timestamp: ts,
      status: 'complete',
      proposedAction,
    };

    setAttachment(null);
    setInputVal('');
    if (textareaRef.current) textareaRef.current.style.height = '7rem';
    setStreaming(true);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConvId ? { ...c, updatedAt: ts, messages: [...c.messages, uMsg, aMsg] } : c
      )
    );

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const updateAssistantMsg = (updater: (m: AiMessage) => AiMessage) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                messages: c.messages.map((m) => (m.id === aMsgId ? updater(m) : m)),
              }
            : c
        )
      );
    };

    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: q,
          requestedModel,
          history: priorHistory,
          chartContext: buildChartTelemetry(),
          attachmentText: currentAttachment?.content || '',
        }),
      });

      if (!response.ok || !response.body) {
        let errText = `AI service returned HTTP ${response.status}.`;
        try {
          const errJson = (await response.json()) as { error?: string };
          if (errJson.error) errText = errJson.error;
        } catch {
          // ignore parse failure
        }
        updateAssistantMsg((m) => ({
          ...m,
          text: errText,
          streaming: false,
          toolUsed: null,
          status: 'error',
        }));
        setStreaming(false);
        abortControllerRef.current = null;
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';

        for (const chunk of events) {
          const lines = chunk.split('\n');
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const rawJson = line.slice(6).trim();
            if (!rawJson) continue;
            try {
              const evt = JSON.parse(rawJson) as {
                type?: string;
                text?: string;
                message?: string;
              };
              if (evt.type === 'delta' && evt.text) {
                updateAssistantMsg((m) => ({
                  ...m,
                  text: m.text + evt.text,
                  toolUsed: null,
                }));
              } else if (evt.type === 'error') {
                updateAssistantMsg((m) => ({
                  ...m,
                  text: m.text
                    ? `${m.text}\n\n**Error:** ${evt.message || 'Stream interrupted.'}`
                    : evt.message || 'AI request failed.',
                  streaming: false,
                  toolUsed: null,
                  status: 'error',
                }));
              } else if (evt.type === 'done') {
                updateAssistantMsg((m) => ({
                  ...m,
                  streaming: false,
                  toolUsed: null,
                }));
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
      }

      updateAssistantMsg((m) => ({
        ...m,
        streaming: false,
        toolUsed: null,
      }));
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        updateAssistantMsg((m) => ({
          ...m,
          streaming: false,
          toolUsed: null,
          status: 'interrupted',
        }));
      } else {
        updateAssistantMsg((m) => ({
          ...m,
          text:
            err instanceof Error
              ? err.message
              : 'Network error while communicating with MEVO AI server.',
          streaming: false,
          toolUsed: null,
          status: 'error',
        }));
      }
    } finally {
      setStreaming(false);
      abortControllerRef.current = null;
    }
  };

  useEffect(() => {
    if (open && externalPrompt) {
      onConsumeExternalPrompt();
      sendPrompt(externalPrompt);
    }
  }, [open, externalPrompt]);

  const createNewConversation = () => {
    const ts = new Date().toISOString().slice(11, 16);
    const cv: AiConversation = {
      id: 'conv_' + Date.now(),
      title: `${chart.symbol} (${chart.tf}) Briefing`,
      symbol: chart.symbol,
      updatedAt: ts,
      messages: [
        {
          id: 'welcome_' + Date.now(),
          role: 'assistant',
          status: 'complete',
          text: `MEVO AI is attached to ${chart.symbol} (${chart.tf}). I strictly separate observed chart/adapter data from analytical interpretations and never fabricate live prices or broker executions.`,
          timestamp: ts,
        },
      ],
    };
    setConversations((prev) => [cv, ...prev]);
    setActiveConvId(cv.id);
    setHistoryOpen(false);
  };

  const lastAssistantMsg = useMemo(() => {
    const msgs = activeConv?.messages || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'assistant' && !msgs[i].streaming) return msgs[i];
    }
    return null;
  }, [activeConv?.messages]);

  const { primaryChips, extraChips } = useMemo(() => {
    const sym = chart.symbol;
    const tf = chart.tf;
    const modeLabelMap: Record<ChartConfig['type'], string> = {
      candle: 'Candlestick',
      hollow: 'Hollow Candle',
      ohlc: 'OHLC Bar',
      line: 'Line',
      area: 'Area',
      baseline: 'Baseline',
      heikin: 'Heikin-Ashi',
      renko: 'Renko',
      range: 'Range Bar',
    };
    const modeLabel = modeLabelMap[chart.type] || chart.type;
    const visibleInds = chart.indicators.filter((i) => i.visible);
    const topInd = visibleInds[0];
    const replyLower = (lastAssistantMsg?.text || '').toLowerCase();
    const isInitialWelcome = !lastAssistantMsg || lastAssistantMsg.id.startsWith('welcome');

    const modeChip = (() => {
      if (chart.type === 'heikin') {
        return {
          label: `${sym} ${tf} Heikin trend flip`,
          prompt: `Analyze ${sym} (${tf}) in Heikin-Ashi mode: identify momentum continuation vs reversal wicks.`,
        };
      }
      if (chart.type === 'renko') {
        return {
          label: `${sym} Renko brick structure`,
          prompt: `Analyze ${sym} (${tf}) Renko brick structure: filter noise and map key structural pivots.`,
        };
      }
      if (chart.type === 'range') {
        return {
          label: `${sym} ${tf} range breakouts`,
          prompt: `Evaluate ${sym} (${tf}) Range Bar compression and breakout expansion thresholds.`,
        };
      }
      if (chart.type === 'baseline') {
        return {
          label: `${sym} ${tf} baseline regime`,
          prompt: `Check ${sym} (${tf}) Baseline deviation above/below reference equilibrium.`,
        };
      }
      if (chart.type === 'line' || chart.type === 'area') {
        return {
          label: `${sym} ${tf} ${modeLabel} slope`,
          prompt: `Assess ${sym} (${tf}) ${modeLabel} closing slope, EMA20 alignment, and regime drift.`,
        };
      }
      return {
        label: `${sym} ${tf} MTF structure`,
        prompt: `Mark multi-timeframe structure on ${sym} (${tf} · ${modeLabel} mode): swing highs, BOS, and POC.`,
      };
    })();

    const responseChip = (() => {
      if (lastAssistantMsg?.proposedAction?.status === 'Pending Approval') {
        return {
          label: `Verify ${sym} alert trigger`,
          prompt: `Verify risk/reward around the proposed ${sym} (${tf}) alert level at ${fmtPx(lastAssistantMsg.proposedAction.price, sym)}.`,
        };
      }
      if (!isInitialWelcome && (replyLower.includes('no market data') || replyLower.includes('disconnected'))) {
        return {
          label: `Diagnose ${sym} feed`,
          prompt: `Summarize ${sym} (${tf}) adapter status and what data is needed to resume analysis.`,
        };
      }
      if (!isInitialWelcome && (replyLower.includes('strategy') || replyLower.includes('backtest') || replyLower.includes('target projection'))) {
        return {
          label: `Stress-test ${tf} ATR stop`,
          prompt: `Stress-test the ${sym} (${tf}) 1.5x ATR invalidation stop and 2R target against recent bar volatility.`,
        };
      }
      if (!isInitialWelcome && (replyLower.includes('bos') || replyLower.includes('swing') || replyLower.includes('poc'))) {
        return {
          label: `Trace ${sym} POC & delta`,
          prompt: `Inspect ${sym} (${tf}) Point of Control reaction and 20-bar CVD order flow confirmation.`,
        };
      }
      if (!isInitialWelcome && (replyLower.includes('ema') || replyLower.includes('rsi') || replyLower.includes('atr'))) {
        return {
          label: `Build ${sym} ${tf} trade plan`,
          prompt: `Build a structured ${sym} (${tf}) strategy blueprint from the latest EMA/RSI/ATR readings.`,
        };
      }
      if (rightTab === 'footprint') {
        return {
          label: `${sym} footprint delta`,
          prompt: `Analyze ${sym} (${tf}) CVD delta imbalances and volume POC positioning.`,
        };
      }
      if (rightTab === 'book') {
        return {
          label: `${sym} L2 liquidity scan`,
          prompt: `Scan ${sym} (${tf}) liquidity zones, spread behavior, and near-term structural levels.`,
        };
      }
      if (rightTab === 'journal') {
        return {
          label: `Size ${sym} ATR risk`,
          prompt: `Calculate ATR(14)-based stop distance and position risk guidelines for ${sym} (${tf}).`,
        };
      }
      return {
        label: topInd ? `Check ${topInd.id.toUpperCase()} · ${sym}` : `Check ${sym} EMA alignment`,
        prompt: `Check indicator alignment (${visibleInds.map((i) => i.id.toUpperCase()).join(', ') || 'EMA20/RSI14'}) on ${sym} (${tf}).`,
      };
    })();

    const primary = [
      {
        label: 'Backtest',
        prompt: `Backtest ${sym} (${tf}, ${modeLabel} mode) strategy rules with ATR stop, 2R target, and lookback alignment.`,
        featured: true,
      },
      { ...modeChip, featured: false },
      { ...responseChip, featured: false },
    ];

    const extra = [
      {
        label: `${tf} volatility & volume`,
        prompt: `Volatility & volume regime analysis for ${sym} (${tf} · ${modeLabel}).`,
      },
      {
        label: `Propose ${sym} ${tf} alert`,
        prompt: `Propose ${sym} alert level above recent close on ${tf}.`,
      },
    ];

    return { primaryChips: primary, extraChips: extra };
  }, [chart.symbol, chart.tf, chart.type, chart.indicators, rightTab, lastAssistantMsg]);

  const handleMicToggle = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
      };
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      onToast('Voice dictation unavailable in this browser — type in Reply to Quant');
      textareaRef.current?.focus();
      return;
    }
    try {
      const rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = false;
      setListening(true);
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          setInputVal((prev) => (prev ? `${prev} ${transcript}` : transcript));
          requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (el) {
              el.style.height = 'auto';
              el.style.height = `${Math.min(256, Math.max(112, el.scrollHeight))}px`;
            }
          });
        }
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      rec.start();
    } catch {
      setListening(false);
      textareaRef.current?.focus();
    }
  };

  const filteredHistory = conversations.filter(
    (x) =>
      x.title.toLowerCase().includes(histSearch.toLowerCase()) ||
      (x.symbol || '').toLowerCase().includes(histSearch.toLowerCase())
  );

  return (
    <>
      {open && (
        <aside className="mevo-ai-drawer" aria-label="MEVO AI Copilot">
          <div className="mai-hdr">
            <div className="mai-hdr-top">
              <div className="mai-brand">
                <span
                  style={{
                    display: 'inline-flex',
                    width: 22,
                    height: 22,
                    borderRadius: 6,
                    background: 'linear-gradient(135deg,#3B82F6,#1E3A8A)',
                    color: '#fff',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 12,
                  }}
                >
                  ✦
                </span>
                <span>MEVO AI</span>
                <span className="mai-health" title="Connected AI Engine status">
                  {connectedModels.length > 0
                    ? `● ${connectedModels.length} AI Connected`
                    : modelsLoading
                      ? '● Probing AI…'
                      : '● AI Offline'}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <button onClick={() => setHistoryOpen((v) => !v)} title="Conversation History">
                  Hist
                </button>
                <button onClick={createNewConversation} title="New Conversation">
                  + New
                </button>
                <button onClick={onMinimize} title="Minimize to Dock Pill">
                  −
                </button>
                <button onClick={onClose} title="Close (Esc)">
                  ✕
                </button>
              </div>
            </div>

            <div className="mai-live-bar">
              <span>
                Live View:{' '}
                <strong>
                  {chart.symbol} › {chart.tf} ({rightTab})
                </strong>
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: 'var(--text-primary)' }}>
                {authed ? (role === 'operator' ? 'OPERATOR · LOCAL' : 'ANALYST (READ-ONLY)') : 'PUBLIC'}
              </span>
            </div>

            <div className="mai-ctrl-row">
              <button className={`mai-pill ${autoSync ? 'on' : ''}`} onClick={() => setAutoSync((v) => !v)}>
                Auto-Sync: {autoSync ? 'ON' : 'OFF'}
              </button>
              <button className={`mai-pill ${detailMode === 'summary' ? 'on' : ''}`} onClick={() => setDetailMode('summary')}>
                Summary
              </button>
              <button className={`mai-pill ${detailMode === 'full' ? 'on' : ''}`} onClick={() => setDetailMode('full')}>
                Explain in Full
              </button>
              <button className="mai-pill" onClick={() => setAuthed((v) => !v)} style={{ marginLeft: 'auto' }}>
                {authed ? 'Sign Out' : 'Sign In (Sim)'}
              </button>
            </div>
          </div>

          <div className="mai-auth-banner">
            <span>
              {authed
                ? `Signed in (${role === 'operator' ? 'Operator Sim' : 'Read-Only Analyst'}) — ${connectedModels.length} AI model${connectedModels.length === 1 ? '' : 's'} connected.`
                : connectedModels.length > 0
                  ? `Connected to ${connectedModels.length} server AI model${connectedModels.length === 1 ? '' : 's'} (${selectedModelId === 'auto' ? 'Auto · best model for task' : connectedModels.find((m) => m.id === selectedModelId)?.shortLabel || selectedModelId}).`
                  : modelsError || 'Public Mode — connect GEMINI_API_KEY in Settings > Secrets for live AI.'}
            </span>
            {authed && (
              <button
                onClick={() => setRole((r) => (r === 'operator' ? 'analyst' : 'operator'))}
                style={{ fontSize: 9.5, fontWeight: 700, color: '#60A5FA', textDecoration: 'underline' }}
              >
                Switch Role
              </button>
            )}
          </div>

          <div className="mai-body">
            {activeConv?.messages.map((m, idx) => {
              const ents = m.role === 'assistant' ? extractEntities(m.text) : [];
              const act = m.proposedAction;
              return (
                <div key={m.id} className={`mai-msg ${m.role} ${m.isContext ? 'ctx' : ''}`}>
                  <div className="mai-msg-meta">
                    <span>{m.isContext ? `Context Sync · ${m.label}` : m.role === 'user' ? 'You' : 'MEVO AI'}</span>
                    <span>
                      {m.timestamp}
                      {m.status === 'interrupted' && (
                        <>
                          {' '}
                          · <strong>Stopped</strong>
                        </>
                      )}
                      {m.status === 'error' && (
                        <>
                          {' '}
                          · <strong style={{ color: 'var(--bear)' }}>Error</strong>
                        </>
                      )}
                    </span>
                  </div>
                  {m.toolUsed && (
                    <>
                      <div className="mai-tool-pill">⚙ {m.toolUsed}…</div>
                      <br />
                    </>
                  )}
                  <div>
                    {formatMessageText(m.text)}
                    {m.streaming && <span className="mai-cursor" />}
                  </div>
                  {m.isContext && (
                    <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                      <button
                        className={`mai-pill ${m.displayMode === 'summary' ? 'on' : ''}`}
                        onClick={() =>
                          setConversations((prev) =>
                            prev.map((c) =>
                              c.id === activeConv.id
                                ? {
                                    ...c,
                                    messages: c.messages.map((msg) =>
                                      msg.id === m.id
                                        ? { ...msg, displayMode: 'summary', text: msg.summaryText || msg.text }
                                        : msg
                                    ),
                                  }
                                : c
                            )
                          )
                        }
                      >
                        Summary
                      </button>
                      <button
                        className={`mai-pill ${m.displayMode === 'full' ? 'on' : ''}`}
                        onClick={() =>
                          setConversations((prev) =>
                            prev.map((c) =>
                              c.id === activeConv.id
                                ? {
                                    ...c,
                                    messages: c.messages.map((msg) =>
                                      msg.id === m.id
                                        ? { ...msg, displayMode: 'full', text: msg.fullText || msg.text }
                                        : msg
                                    ),
                                  }
                                : c
                            )
                          )
                        }
                      >
                        Explain in Full
                      </button>
                    </div>
                  )}
                  {ents.length > 0 && (
                    <div className="mai-entity-row">
                      {ents.map((sym) => (
                        <button key={sym} className="mai-entity-pill" onClick={() => onJumpSymbol(sym)}>
                          {sym} →
                        </button>
                      ))}
                    </div>
                  )}
                  {act && (
                    <div className="mai-action-card">
                      <div className="mai-action-hdr">
                        <span>{act.title}</span>
                        <span
                          className={`mai-status ${
                            act.status === 'Completed' ? 'ok' : act.status === 'Rejected' || act.status === 'Cancelled' ? 'bad' : ''
                          }`}
                        >
                          {act.status}
                        </span>
                      </div>
                      <div style={{ color: 'var(--text-secondary)', marginBottom: 3 }}>{act.rationale}</div>
                      <div style={{ fontSize: 9.5, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                        Guard: {act.guard} · brokerExecutionSent: false
                      </div>
                      {act.status === 'Pending Approval' ? (
                        <div className="mai-action-btns">
                          <button
                            className="approve"
                            onClick={() => {
                              const ticket = 'SIM-' + Math.random().toString(36).slice(2, 7).toUpperCase();
                              setConversations((prev) =>
                                prev.map((c) =>
                                  c.id === activeConv.id
                                    ? {
                                        ...c,
                                        messages: c.messages.map((msg) =>
                                          msg.id === m.id && msg.proposedAction
                                            ? {
                                                ...msg,
                                                proposedAction: { ...msg.proposedAction, status: 'Completed', ticket },
                                              }
                                            : msg
                                        ),
                                      }
                                    : c
                                )
                              );
                              onApproveAlert(chart.symbol, act.price);
                            }}
                          >
                            Approve &amp; Execute
                          </button>
                          <button
                            onClick={() =>
                              setConversations((prev) =>
                                prev.map((c) =>
                                  c.id === activeConv.id
                                    ? {
                                        ...c,
                                        messages: c.messages.map((msg) =>
                                          msg.id === m.id && msg.proposedAction
                                            ? { ...msg, proposedAction: { ...msg.proposedAction, status: 'Rejected' } }
                                            : msg
                                        ),
                                      }
                                    : c
                                )
                              )
                            }
                          >
                            Reject
                          </button>
                          <button
                            onClick={() =>
                              setConversations((prev) =>
                                prev.map((c) =>
                                  c.id === activeConv.id
                                    ? {
                                        ...c,
                                        messages: c.messages.map((msg) =>
                                          msg.id === m.id && msg.proposedAction
                                            ? { ...msg, proposedAction: { ...msg.proposedAction, status: 'Cancelled' } }
                                            : msg
                                        ),
                                      }
                                    : c
                                )
                              )
                            }
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        act.ticket && (
                          <div style={{ marginTop: 4, fontFamily: 'var(--font-mono)', fontSize: 9.5, color: 'var(--bull)' }}>
                            Ticket: {act.ticket}
                          </div>
                        )
                      )}
                    </div>
                  )}
                  {m.role === 'assistant' && !m.streaming && (
                    <div className="mai-msg-actions">
                      <button
                        onClick={() => {
                          try {
                            navigator.clipboard?.writeText(m.text);
                          } catch {
                            // ignore
                          }
                          setCopiedId(m.id);
                          setTimeout(() => setCopiedId(null), 1200);
                        }}
                      >
                        {copiedId === m.id ? '✓ Copied' : 'Copy'}
                      </button>
                      <button
                        onClick={() => {
                          const prevUser = activeConv.messages
                            .slice(0, idx)
                            .reverse()
                            .find((x) => x.role === 'user');
                          if (prevUser) sendPrompt(prevUser.text);
                        }}
                      >
                        ↻ Regenerate
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={msgEndRef} />
          </div>

          {attachment && (
            <div className="mai-attach-bar">
              <span>
                📄 {attachment.name} ({attachment.chars.toLocaleString()} chars extracted)
              </span>
              <button onClick={() => setAttachment(null)} style={{ color: 'var(--bear)' }}>
                Discard
              </button>
            </div>
          )}

          <div className="mai-composer-shell">
            <div className="mai-qchips">
              {primaryChips.map((ch) => (
                <button
                  key={ch.label}
                  className={`mai-qchip ${ch.featured ? 'featured' : ''}`}
                  onClick={() => sendPrompt(ch.prompt)}
                  title={ch.prompt}
                >
                  {ch.featured && <span className="mai-neon-dot" aria-hidden="true" />}
                  <span>{ch.label}</span>
                </button>
              ))}
              {showMoreChips &&
                extraChips.map((ch) => (
                  <button
                    key={ch.label}
                    className="mai-qchip"
                    onClick={() => sendPrompt(ch.prompt)}
                    title={ch.prompt}
                  >
                    <span>{ch.label}</span>
                  </button>
                ))}
              <button
                className="mai-qchip more"
                onClick={() => setShowMoreChips((v) => !v)}
              >
                {showMoreChips ? 'Less ⌃' : `+${extraChips.length} more ⌄`}
              </button>
            </div>

            <div className="mai-card-stack">
              <div className="mai-card-subbar">
                <button
                  className="mai-subbar-btn"
                  onClick={() => {
                    createNewConversation();
                    setModeOpen(false);
                    textareaRef.current?.focus();
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                  </svg>
                  <span>New chat</span>
                </button>
                <button
                  className="mai-subbar-btn test-strategy"
                  onClick={() => {
                    setModeOpen(false);
                    sendPrompt(
                      `Test strategy on ${chart.symbol} (${chart.tf}, ${chart.type} mode): evaluate bias, ATR stop, 2R target, and lookback alignment.`
                    );
                  }}
                  title={`Run strategy diagnostics on ${chart.symbol} (${chart.tf})`}
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="6 3 20 12 6 21 6 3" />
                  </svg>
                  <span>Test strategy</span>
                </button>
              </div>

              <div className="mai-quant-card">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.json,.txt,.log,.pdf"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    if (f.size > 5 * 1024 * 1024) {
                      onToast('File exceeds 5 MB limit');
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                      const raw = String(ev.target?.result || '');
                      setAttachment({ name: f.name, size: f.size, chars: raw.length, content: raw.slice(0, 6000) });
                      onToast(`Attached ${f.name}`);
                    };
                    reader.readAsText(f);
                    e.target.value = '';
                  }}
                />
                <textarea
                  ref={textareaRef}
                  className="quant-composer-textarea resize-y min-h-28 max-h-64"
                  rows={4}
                  value={inputVal}
                  onChange={(e) => {
                    const val = e.target.value;
                    setInputVal(val);
                    const el = e.currentTarget;
                    el.style.height = 'auto';
                    const next = Math.min(256, Math.max(112, el.scrollHeight));
                    el.style.height = `${next}px`;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendPrompt(inputVal);
                    }
                  }}
                  placeholder="Reply to Quant"
                />

                <div className="mai-quant-footer">
                  <div className="mai-quant-left" ref={modeAnchorRef}>
                    {modeOpen && (
                      <div className="mai-mode-pop" role="listbox" aria-label="Connected AI Models">
                        <div className="mai-model-hdr">
                          <span>
                            CONNECTED MODELS ({connectedModels.length})
                          </span>
                          <button
                            onClick={() => void fetchConnectedModels(true)}
                            style={{ padding: '1px 5px', fontSize: 9.5, fontFamily: 'var(--font-mono)' }}
                            title="Refresh connected AI models"
                          >
                            {modelsLoading ? '…' : '↻ Refresh'}
                          </button>
                        </div>

                        <button
                          className={`mai-model-row ${selectedModelId === 'auto' ? 'active' : ''}`}
                          onClick={() => {
                            setSelectedModelId('auto');
                            setModeOpen(false);
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, minWidth: 0 }}>
                            <span className="mai-model-dot auto" />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <strong style={{ fontSize: 11 }}>Auto</strong>
                                <span className="mai-model-badge">TASK ROUTER</span>
                              </div>
                              <div style={{ fontSize: 9.5, color: 'var(--text-secondary)', lineHeight: 1.35, marginTop: 1 }}>
                                Chooses the best model for the current task
                              </div>
                            </div>
                          </div>
                          {selectedModelId === 'auto' && <span style={{ color: 'var(--brass-bright)', fontWeight: 700 }}>✓</span>}
                        </button>

                        {connectedModels.length > 0 ? (
                          connectedModels.map((model) => (
                            <button
                              key={model.id}
                              className={`mai-model-row ${selectedModelId === model.id ? 'active' : ''}`}
                              onClick={() => {
                                setSelectedModelId(model.id);
                                setModeOpen(false);
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, minWidth: 0 }}>
                                <span className="mai-model-dot" />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                    <strong style={{ fontSize: 11 }}>{model.label}</strong>
                                    <span className="mai-model-badge">{model.badge}</span>
                                  </div>
                                  <div style={{ fontSize: 9.5, color: 'var(--text-secondary)', lineHeight: 1.35, marginTop: 1 }}>
                                    {model.description}
                                  </div>
                                </div>
                              </div>
                              {selectedModelId === model.id && (
                                <span style={{ color: 'var(--brass-bright)', fontWeight: 700 }}>✓</span>
                              )}
                            </button>
                          ))
                        ) : (
                          <div className="mai-model-empty">
                            {modelsLoading
                              ? 'Checking server AI model connections…'
                              : modelsError || 'No connected AI models found on the server.'}
                          </div>
                        )}
                      </div>
                    )}
                    <button
                      className="mai-icon-sq"
                      onClick={() => {
                        if (authed && role === 'analyst') {
                          onToast('Uploads disabled in Read-Only Analyst role');
                          return;
                        }
                        fileInputRef.current?.click();
                      }}
                      disabled={authed && role !== 'operator'}
                      title="Attach .csv, .json, .txt, .log, .pdf (max 5 MB)"
                      style={{ opacity: authed && role !== 'operator' ? 0.45 : 1 }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </button>

                    <button
                      className="mai-auto-btn"
                      onClick={() => setModeOpen((v) => !v)}
                      title={
                        selectedModelId === 'auto'
                          ? 'Auto — AI chooses the best model for the current task'
                          : `Active model: ${connectedModels.find((m) => m.id === selectedModelId)?.label || selectedModelId}`
                      }
                    >
                      <span
                        className={`mai-model-dot ${
                          connectedModels.length === 0 ? 'off' : selectedModelId === 'auto' ? 'auto' : ''
                        }`}
                        style={{ marginTop: 0 }}
                      />
                      <span>
                        {selectedModelId === 'auto'
                          ? 'Auto'
                          : connectedModels.find((m) => m.id === selectedModelId)?.shortLabel || selectedModelId}
                      </span>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    {streaming ? (
                      <button className="mai-stop-sq" onClick={stopStream} title="Stop generation">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                          <rect x="6" y="6" width="12" height="12" rx="2" />
                        </svg>
                      </button>
                    ) : inputVal.trim().length > 0 ? (
                      <>
                        <button
                          className={`mai-mic-btn ${listening ? 'listening' : ''}`}
                          onClick={handleMicToggle}
                          title="Voice Dictation"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="9" y="3" width="6" height="11" rx="3" />
                            <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
                          </svg>
                        </button>
                        <button
                          className="mai-send-arrow"
                          onClick={() => sendPrompt(inputVal)}
                          title="Send (Enter)"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 19V5M5 12l7-7 7 7" />
                          </svg>
                        </button>
                      </>
                    ) : (
                      <button
                        className={`mai-mic-btn ${listening ? 'listening' : ''}`}
                        onClick={handleMicToggle}
                        title="Voice Dictation"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="9" y="3" width="6" height="11" rx="3" />
                          <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {historyOpen && (
            <div className="mai-history">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>Saved Conversations</strong>
                <button onClick={() => setHistoryOpen(false)}>✕</button>
              </div>
              <input
                value={histSearch}
                onChange={(e) => setHistSearch(e.target.value)}
                placeholder="Search threads by title or symbol…"
              />
              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {filteredHistory.length ? (
                  filteredHistory.map((x) => (
                    <div
                      key={x.id}
                      className={`mai-hist-item ${x.id === activeConv?.id ? 'active' : ''}`}
                      onClick={() => {
                        if (editingHistId === x.id) return;
                        setActiveConvId(x.id);
                        setHistoryOpen(false);
                      }}
                    >
                      {editingHistId === x.id ? (
                        <>
                          <input
                            value={editHistTitle}
                            onChange={(e) => setEditHistTitle(e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                setConversations((prev) =>
                                  prev.map((c) =>
                                    c.id === x.id ? { ...c, title: editHistTitle.trim() || c.title } : c
                                  )
                                );
                                setEditingHistId(null);
                              }
                            }}
                            style={{ flex: 1, padding: '3px 6px', fontSize: 11 }}
                            autoFocus
                          />
                          <button
                            className="mai-pill on"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConversations((prev) =>
                                prev.map((c) =>
                                  c.id === x.id ? { ...c, title: editHistTitle.trim() || c.title } : c
                                )
                              );
                              setEditingHistId(null);
                            }}
                          >
                            Save
                          </button>
                        </>
                      ) : (
                        <>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: 11.5,
                                color: 'var(--text-primary)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {x.title}
                            </div>
                            <div style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                              {x.symbol || ''} · {x.messages.length} msgs · {x.updatedAt}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 3 }}>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingHistId(x.id);
                                setEditHistTitle(x.title);
                              }}
                              title="Rename"
                            >
                              ✎
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = conversations.filter((c) => c.id !== x.id);
                                setConversations(next);
                                if (activeConvId === x.id) setActiveConvId(next[0]?.id || null);
                              }}
                              title="Delete"
                              style={{ color: 'var(--bear)' }}
                            >
                              ✕
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))
                ) : (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: 10 }}>No matching conversations.</div>
                )}
              </div>
            </div>
          )}
        </aside>
      )}

      {!open && minimized && (
        <button className="mai-dock-pill" onClick={onRestore} title="Restore MEVO AI Copilot">
          <span className="mai-dock-dot" />
          <span>MEVO AI</span>
        </button>
      )}
    </>
  );
};
