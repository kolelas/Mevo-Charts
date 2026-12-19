import React, { useEffect, useRef, useState } from 'react';
import { calcATR, calcEMA, calcRSI } from '../engine/indicators';
import { fmtPx, instOf, INSTRUMENTS, MarketDataAdapter } from '../engine/marketData';
import type { AiAttachment, AiConversation, AiMessage, Bar, ChartConfig, RightTab } from '../types/mevo';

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

  const streamTimerRef = useRef<number | null>(null);
  const lastCtxKeyRef = useRef<string>('');
  const msgEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeConv = conversations.find((c) => c.id === activeConvId) || conversations[0];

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
    if (streamTimerRef.current) {
      window.clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    setStreaming(false);
    if (!activeConv) return;
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== activeConv.id) return c;
        const msgs = c.messages.map((m, idx) =>
          idx === c.messages.length - 1 && m.streaming ? { ...m, streaming: false, status: 'interrupted' as const } : m
        );
        return { ...c, messages: msgs };
      })
    );
  };

  const buildReply = (q: string) => {
    if (!bars.length) {
      return `No market data is currently available for ${chart.symbol} (${chart.tf}) from the active adapter. I cannot evaluate prices, indicators, or structure until a feed or CSV is loaded.`;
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

    const ql = q.toLowerCase();
    const attNote = attachment
      ? `\n\n**Attached Context (${attachment.name}):** Loaded ${attachment.chars.toLocaleString()} characters into local prompt buffer.`
      : '';

    if (ql.includes('strategy') || ql.includes('blueprint')) {
      const bullBias = last.c >= (ema20 ?? last.c);
      const entry = bullBias ? Math.max(pocPx, ema20 ?? pocPx) : Math.min(pocPx, ema20 ?? pocPx);
      const stop = bullBias ? entry - (atr14 || 0) * 1.5 : entry + (atr14 || 0) * 1.5;
      const tp = bullBias ? entry + (atr14 || 0) * 3.0 : entry - (atr14 || 0) * 3.0;
      return `**Observed Market Data (${chart.symbol} ${chart.tf}):** Close ${fmtPx(last.c, chart.symbol)}, EMA20 ${fmtPx(ema20, chart.symbol)}, EMA50 ${fmtPx(ema50, chart.symbol)}, ATR(14) ${fmtPx(atr14, chart.symbol)}, POC ${fmtPx(pocPx, chart.symbol)}, 20-Bar CVD ${cvd20 >= 0 ? '+' : ''}${cvd20}.\n\n**Strategy Blueprint (Research / Paper Sim Only):**\n- **Regime Filter:** ${bullBias ? 'Long bias while close > EMA20' : 'Short bias while close < EMA20'} (${bos})\n- **Reference Entry Zone:** ${fmtPx(entry, chart.symbol)}\n- **Volatility Invalidation (1.5× ATR):** ${fmtPx(stop, chart.symbol)}\n- **Target Projection (3.0× ATR, 2R):** ${fmtPx(tp, chart.symbol)}\n- **Note:** Validate out-of-sample with fees & slippage before any live research conclusion.${attNote}`;
    }

    if (ql.includes('build indicator') || ql.includes('custom indicator') || ql.includes('code')) {
      return `**Indicator Spec (EMA Ribbon + ATR Volatility Band):**\n- Inputs: fast=20, slow=50, atrLen=14, mult=1.5\n- Signal: Trend state EMA(fast) > EMA(slow); upper/lower envelopes EMA(fast) ± mult * ATR(atrLen)\n- Pine-style snippet: emaF = ta.ema(close, 20); band = ta.atr(14) * 1.5; plot(emaF + band);\n- Current chart reading: EMA20 = ${fmtPx(ema20, chart.symbol)}, Upper Band ≈ ${fmtPx((ema20 ?? last.c) + (atr14 || 0) * 1.5, chart.symbol)}.\n\nUse **Indicators → Templates** to apply live overlays directly onto ${chart.symbol}.${attNote}`;
    }

    const instText = `**${chart.symbol} (${chart.tf}) Institutional Scan:**\n**Structure:** ${bos}. 40-bar range ${fmtPx(lo40, chart.symbol)} – ${fmtPx(hi40, chart.symbol)}.\n**Order Flow (Sim):** 20-bar CVD ${cvd20 >= 0 ? '+' : ''}${cvd20} · Approx POC ${fmtPx(pocPx, chart.symbol)}.\n**Quant / Risk:** ATR(14) ${fmtPx(atr14, chart.symbol)} · Bar σ ${sigma.toFixed(2)}% · RSI(14) ${rsi14 != null ? rsi14.toFixed(1) : 'N/A'}.`;
    if (ql.includes('scan') || ql.includes('structure')) {
      return instText + attNote;
    }

    const dataMsg = `${chart.symbol} (${chart.tf}, ${adapter.getMeta(chart.symbol).status}): Last close ${fmtPx(last.c, chart.symbol)}, 30-bar range ${fmtPx(lo30, chart.symbol)} – ${fmtPx(hi30, chart.symbol)} (${rngPct.toFixed(2)}%), EMA(20) ${fmtPx(ema20, chart.symbol)}, RSI(14) ${rsi14 != null ? rsi14.toFixed(1) : 'N/A'}, Last vol ${last.v.toLocaleString()} vs 30-bar avg ${Math.round(avgVol).toLocaleString()}.`;
    const pos = ((last.c - lo30) / (hi30 - lo30 || 1)) * 100;
    const interp = ql.includes('indicator')
      ? `Price is ${last.c >= (ema20 ?? last.c) ? 'above' : 'below'} the 20-period EMA, consistent with ${last.c >= (ema20 ?? last.c) ? 'upward' : 'downward'} short-term drift. RSI(14) at ${rsi14?.toFixed(1)} sits in the ${rsi14 != null && rsi14 > 70 ? 'elevated (>70)' : rsi14 != null && rsi14 < 30 ? 'compressed (<30)' : 'neutral (30–70)'} band.`
      : ql.includes('vol')
        ? `Last bar volume is ${last.v > avgVol * 1.25 ? 'notably above' : last.v < avgVol * 0.75 ? 'below' : 'near'} the 30-bar average. Recent 30-bar span of ${rngPct.toFixed(2)}% characterizes current range volatility.`
        : `Within the last 30 bars, price sits at the ${pos.toFixed(0)}th percentile of the observed range (${pos > 70 ? 'near upper resistance' : pos < 30 ? 'near lower support' : 'mid-range consolidation'}). Educational note only—verify against your own execution rules.`;

    return `**Observed Market Data:** ${dataMsg}\n\n${instText}\n\n**Analytical Interpretation:** ${interp}${attNote}`;
  };

  const sendPrompt = (promptText: string) => {
    const q = promptText.trim();
    if (!q || streaming || !activeConv) return;
    const targetConvId = activeConv.id;
    const ts = new Date().toISOString().slice(11, 16);
    const fullReply = buildReply(q);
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

    const uMsg: AiMessage = {
      id: 'u_' + Date.now(),
      role: 'user',
      text: q + (attachment ? ` [Attached: ${attachment.name}]` : ''),
      timestamp: ts,
      status: 'complete',
    };
    const aMsgId = 'a_' + (Date.now() + 1);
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
    setStreaming(true);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConvId ? { ...c, updatedAt: ts, messages: [...c.messages, uMsg, aMsg] } : c
      )
    );

    const words = fullReply.split(' ');
    let wi = 0;
    streamTimerRef.current = window.setInterval(() => {
      if (wi < words.length) {
        const nextWord = words[wi++];
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aMsgId
                      ? {
                          ...m,
                          text: m.text + (wi === 1 ? '' : ' ') + nextWord,
                          toolUsed: wi > 3 ? null : m.toolUsed,
                        }
                      : m
                  ),
                }
              : c
          )
        );
      } else {
        if (streamTimerRef.current) {
          window.clearInterval(streamTimerRef.current);
          streamTimerRef.current = null;
        }
        setStreaming(false);
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aMsgId ? { ...m, streaming: false, toolUsed: null } : m
                  ),
                }
              : c
          )
        );
      }
    }, 28);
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

  const chips = [
    `Full ${chart.symbol} structure scan`,
    `Build ${chart.symbol} strategy blueprint`,
    `Build indicator spec`,
    `Volatility & volume`,
    `Propose ${chart.symbol} alert`,
  ];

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
                <span className="mai-health" title="Backend connection status">
                  {authed ? '● Operator (Sim)' : '● Local Mode'}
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
                ? `Signed in (${role === 'operator' ? 'Operator Sim' : 'Read-Only Analyst'}) — local browser state.`
                : 'Public Mode — local browser demo (no private /api/mevo backend).'}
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
                    </span>
                  </div>
                  {m.toolUsed && (
                    <>
                      <div className="mai-tool-pill">⚙ querying {m.toolUsed}…</div>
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

          <div className="mai-chips">
            {chips.map((ch) => (
              <button key={ch} className="mai-chip" onClick={() => sendPrompt(ch)}>
                {ch}
              </button>
            ))}
          </div>

          <div className="mai-composer">
            <div className="mai-comp-row">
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
                    setAttachment({ name: f.name, size: f.size, chars: String(ev.target?.result || '').length });
                    onToast(`Attached ${f.name}`);
                  };
                  reader.readAsText(f);
                  e.target.value = '';
                }}
              />
              <button
                onClick={() => {
                  if (authed && role === 'analyst') {
                    onToast('Uploads disabled in Read-Only Analyst role');
                    return;
                  }
                  fileInputRef.current?.click();
                }}
                disabled={authed && role !== 'operator'}
                title="Attach .csv, .json, .txt, .log, .pdf (max 5 MB)"
                style={{
                  height: 40,
                  padding: '0 11px',
                  border: '1px solid rgba(96,165,250,0.25)',
                  borderRadius: 6,
                  fontSize: 14,
                  opacity: authed && role !== 'operator' ? 0.45 : 1,
                }}
              >
                📎
              </button>
              <textarea
                rows={3}
                value={inputVal}
                onChange={(e) => setInputVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendPrompt(inputVal);
                  }
                }}
                placeholder="Ask MEVO AI about visible price action, indicators, or structure…"
              />
              {!streaming ? (
                <button className="mai-send" onClick={() => sendPrompt(inputVal)}>
                  Send
                </button>
              ) : (
                <button className="mai-stop" onClick={stopStream}>
                  ■ Stop
                </button>
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: 'var(--text-muted)' }}>
              <span>Enter to send · Shift+Enter newline · Esc closes</span>
              <span>
                {conversations.length} saved thread{conversations.length === 1 ? '' : 's'}
              </span>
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
          <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: '#60A5FA' }} />
          <span>MEVO AI</span>
        </button>
      )}
    </>
  );
};
