import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { calcEMA, calcRSI } from '../engine/indicators';
import {
  fmtPx,
  inferDecimalsFromSymbol,
  instOf,
  INSTRUMENTS,
  MarketDataAdapter,
} from '../engine/marketData';
import { buildAlertDraftProposalFromPrompt, type InstitutionalAlert } from '../engine/alerts';
import { runQuantAnalysis } from '../engine/quant/agents';
import type {
  AiAttachment,
  AiConversation,
  AiMessage,
  Bar,
  ChartConfig,
  ConnectedAiModel,
  RightTab,
} from '../types/mevo';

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
  onApproveStructuredAlert?: (alert: InstitutionalAlert) => void;
  onOpenAlertBuilderDraft?: (alert: InstitutionalAlert) => void;
  onToast: (msg: string) => void;
  onOpenScriptStudio?: (scriptSource?: string) => void;
  replayContextSummary?: string;
  journalContextSummary?: string;
  intelligenceContextSummary?: string;
  onOpenIntelligence?: () => void;
}

function formatInlineMarkdown(line: string, keyPrefix: string): React.ReactNode {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  let offset = 0;
  return tokens.map((part) => {
    const k = `${keyPrefix}_${offset}`;
    offset += part.length;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={k}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={k} className="mai-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={k}>{part}</React.Fragment>;
  });
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|');
  return cells.length >= 2 && cells.every((c) => /^:?-+:?$/.test(c.trim()));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function formatMessageText(text: string): React.ReactNode {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr_${i}`} />);
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = formatInlineMarkdown(headingMatch[2], `h_${i}`);
      if (level === 1) blocks.push(<h1 key={`h_${i}`}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={`h_${i}`}>{content}</h2>);
      else blocks.push(<h3 key={`h_${i}`}>{content}</h3>);
      i += 1;
      continue;
    }

    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const start = i;
      const headers = splitTableRow(lines[i]);
      const headerEntries = headers.map((text, idx) => ({ id: `th_${start}_${idx}_${text.slice(0, 12)}`, text }));
      i += 2;
      const rows: { id: string; cells: { id: string; text: string }[] }[] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        const lineNum = i;
        const parsed = splitTableRow(lines[lineNum]);
        rows.push({
          id: `tr_${lineNum}`,
          cells: headerEntries.map((hdr, ci) => ({
            id: `td_${lineNum}_${hdr.id}`,
            text: parsed[ci] ?? '',
          })),
        });
        i += 1;
      }
      blocks.push(
        <div key={`tbl_${start}`} className="mai-prose-table-wrap">
          <table>
            <thead>
              <tr>
                {headerEntries.map((hdr) => (
                  <th key={hdr.id}>{formatInlineMarkdown(hdr.text, hdr.id)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  {row.cells.map((cell) => (
                    <td key={cell.id}>
                      {formatInlineMarkdown(cell.text, cell.id)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (trimmed.startsWith('> ')) {
      const start = i;
      const quoteLines: { id: string; text: string }[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push({ id: `bq_${i}`, text: lines[i].trim().slice(2) });
        i += 1;
      }
      blocks.push(
        <blockquote key={`bq_${start}`}>
          {quoteLines.map((ql, qi) => (
            <React.Fragment key={ql.id}>
              {formatInlineMarkdown(ql.text, ql.id)}
              {qi < quoteLines.length - 1 && <br />}
            </React.Fragment>
          ))}
        </blockquote>
      );
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const start = i;
      const items: { id: string; text: string }[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push({ id: `ul_${i}`, text: lines[i].trim().replace(/^[-*]\s+/, '') });
        i += 1;
      }
      blocks.push(
        <ul key={`ul_${start}`}>
          {items.map((item) => (
            <li key={item.id}>{formatInlineMarkdown(item.text, item.id)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const start = i;
      const items: { id: string; text: string }[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push({ id: `ol_${i}`, text: lines[i].trim().replace(/^\d+\.\s+/, '') });
        i += 1;
      }
      blocks.push(
        <ol key={`ol_${start}`}>
          {items.map((item) => (
            <li key={item.id}>{formatInlineMarkdown(item.text, item.id)}</li>
          ))}
        </ol>
      );
      continue;
    }

    const start = i;
    const paraLines: { id: string; text: string }[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        /^(#{1,3})\s+/.test(cur) ||
        /^(-{3,}|\*{3,})$/.test(cur) ||
        cur.startsWith('> ') ||
        /^[-*]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push({ id: `p_${i}`, text: lines[i] });
      i += 1;
    }
    blocks.push(
      <p key={`p_${start}`}>
        {paraLines.map((pl, pi) => (
          <React.Fragment key={pl.id}>
            {formatInlineMarkdown(pl.text, pl.id)}
            {pi < paraLines.length - 1 && <br />}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return blocks.length > 0 ? blocks : <p>{text}</p>;
}

function formatMessageContent(
  text: string,
  onOpenScriptStudio?: (code: string) => void,
  onToast?: (msg: string) => void
): React.ReactNode {
  if (!text.includes('```')) {
    return formatMessageText(text);
  }

  const codeBlockRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  const elements: React.ReactNode[] = [];
  for (let match = codeBlockRegex.exec(text); match !== null; match = codeBlockRegex.exec(text)) {
    if (match.index > lastIndex) {
      const regularText = text.substring(lastIndex, match.index);
      elements.push(
        <React.Fragment key={`txt-${lastIndex}`}>{formatMessageText(regularText)}</React.Fragment>
      );
    }
    const lang = match[1]?.toLowerCase() || '';
    const code = match[2];
    const isMevoScript =
      lang === 'mevoscript' ||
      lang === 'pine' ||
      lang === 'pinescript' ||
      code.includes('//@version=1') ||
      code.includes('indicator(');

    elements.push(
      <div
        key={`code-${match.index}`}
        style={{
          margin: '12px 0',
          borderRadius: 6,
          backgroundColor: '#070B14',
          border: '1px solid var(--border-strong)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '6px 12px',
            backgroundColor: '#0D1526',
            borderBottom: '1px solid var(--border)',
            fontSize: 11,
            fontWeight: 500,
            fontFamily: 'var(--font-mono)',
            color: 'var(--text-secondary)',
          }}
        >
          <span>{isMevoScript ? 'λ MEVO Script' : (lang || 'code')}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              style={{
                background: 'transparent',
                border: 'none',
                color: '#60A5FA',
                cursor: 'pointer',
                fontSize: 11,
                fontWeight: 500,
              }}
              onClick={() => {
                try {
                  navigator.clipboard?.writeText(code);
                  onToast?.('Code copied to clipboard');
                } catch {
                  // ignore
                }
              }}
            >
              Copy
            </button>
            {isMevoScript && onOpenScriptStudio && (
              <button
                type="button"
                style={{
                  background: 'rgba(46,196,182,0.15)',
                  border: '1px solid rgba(46,196,182,0.4)',
                  borderRadius: 4,
                  color: '#2EC4B6',
                  cursor: 'pointer',
                  fontSize: 11,
                  padding: '2px 8px',
                  fontWeight: 600,
                }}
                onClick={() => {
                  onOpenScriptStudio(code.trim());
                  onToast?.('Loaded indicator into MEVO Script Studio');
                }}
              >
                Open in Studio ↗
              </button>
            )}
          </div>
        </div>
        <pre
          style={{
            margin: 0,
            padding: '10px 12px',
            fontSize: 12,
            lineHeight: 1.55,
            fontFamily: 'var(--font-mono)',
            color: '#E2E8F0',
            overflowX: 'auto',
            whiteSpace: 'pre',
          }}
        >
          <code>{code}</code>
        </pre>
      </div>
    );
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    elements.push(
      <React.Fragment key={`txt-${lastIndex}`}>{formatMessageText(text.substring(lastIndex))}</React.Fragment>
    );
  }

  return elements.length > 0 ? elements : formatMessageText(text);
}

function extractEntities(text: string, adapter: MarketDataAdapter): string[] {
  const hits: string[] = [];
  const catalog = [
    ...adapter.getSymbolCatalog('spot'),
    ...adapter.getSymbolCatalog('usdm'),
    ...adapter.getSymbolCatalog('coinm'),
  ];
  for (const s of catalog) {
    if (text.includes(s.symbol) && !hits.includes(s.symbol)) {
      hits.push(s.symbol);
      if (hits.length >= 4) return hits;
    }
  }
  INSTRUMENTS.forEach((i) => {
    if (text.includes(i.symbol) && !hits.includes(i.symbol) && hits.length < 4) hits.push(i.symbol);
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
  onApproveStructuredAlert,
  onOpenAlertBuilderDraft,
  onToast,
  onOpenScriptStudio,
  replayContextSummary,
  journalContextSummary,
  intelligenceContextSummary,
  onOpenIntelligence,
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

  const fetchConnectedModels = useCallback(async (refresh = false) => {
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
  }, []);

  useEffect(() => {
    if (open) {
      void fetchConnectedModels(false);
    }
  }, [open, fetchConnectedModels]);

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

  const ctxSyncRef = useRef({ chart, bars, adapter, activeConv, detailMode });
  ctxSyncRef.current = { chart, bars, adapter, activeConv, detailMode };

  useEffect(() => {
    void activeConv?.messages.length;
    void streaming;
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConv?.messages.length, streaming]);

  // Auto-sync context briefing when authenticated & switching symbols/timeframes
  useEffect(() => {
    const key = `${chart.symbol}|${chart.tf}|${chart.marketType || 'spot'}|${rightTab}`;
    const snap = ctxSyncRef.current;
    if (open && autoSync && authed && lastCtxKeyRef.current && lastCtxKeyRef.current !== key && snap.activeConv) {
      const curBars = snap.bars;
      const curChart = snap.chart;
      const closes = curBars.map((b) => b.c);
      const last = curBars[curBars.length - 1];
      const meta = snap.adapter.getMeta(
        curChart.symbol,
        curChart.tf,
        curChart.marketType,
        curChart.seriesType,
        curChart.contractType,
        curChart.pair
      );
      let summary = `No OHLCV data available for ${curChart.symbol} (${curChart.tf}) — ${meta.status}.`;
      let full = `${summary} Reconnect Binance feed or import CSV/JSON to run deterministic quant analysis.`;
      if (curBars.length && last) {
        const report = runQuantAnalysis({ chart: curChart, bars: curBars, meta });
        const slice = curBars.slice(-30);
        const hi = Math.max(...slice.map((b) => b.h));
        const lo = Math.min(...slice.map((b) => b.l));
        const ema20 = calcEMA(closes, 20).slice(-1)[0];
        const rsi14 = calcRSI(closes, 14).slice(-1)[0];
        const pos = ((last.c - lo) / (hi - lo || 1)) * 100;
        summary = `${curChart.symbol} (${curChart.tf} · ${meta.exchange}): Close ${fmtPx(last.c, curChart.symbol)} · EMA20 ${fmtPx(
          ema20,
          curChart.symbol
        )} · RSI14 ${rsi14 != null ? rsi14.toFixed(1) : 'N/A'} (${pos.toFixed(0)}% of 30-bar range) · Regime ${report.structure.regime}.`;
        full = `${summary}\n\n30-bar range spans ${fmtPx(lo, curChart.symbol)} to ${fmtPx(hi, curChart.symbol)} (${(
          ((hi - lo) / (lo || 1)) *
          100
        ).toFixed(2)}%). Stats: p=${report.stats.twoSidedPValue != null ? report.stats.twoSidedPValue.toFixed(4) : 'N/A'}, EWMA σ=${
          report.stats.ewmaVolPct != null ? report.stats.ewmaVolPct.toFixed(2) : 'N/A'
        }%, POC=${report.volumeProfile ? fmtPx(report.volumeProfile.poc, curChart.symbol) : 'N/A'}. Data layers: ${
          meta.layersLoaded?.join('+') || 'none'
        }.`;
      }
      const targetConvId = snap.activeConv.id;
      const ctxMsg: AiMessage = {
        id: 'ctx_' + Date.now(),
        role: 'assistant',
        isContext: true,
        status: 'complete',
        label: `${curChart.symbol} › ${curChart.tf}`,
        summaryText: summary,
        fullText: full,
        displayMode: snap.detailMode,
        text: snap.detailMode === 'full' ? full : summary,
        timestamp: new Date().toISOString().slice(11, 16),
      };
      setConversations((prev) =>
        prev.map((c) => (c.id === targetConvId ? { ...c, messages: [...c.messages, ctxMsg] } : c))
      );
    }
    lastCtxKeyRef.current = key;
  }, [chart.symbol, chart.tf, chart.marketType, rightTab, open, autoSync, authed]);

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

  const buildQuantPayload = () => {
    const meta = adapter.getMeta(
      chart.symbol,
      chart.tf,
      chart.marketType,
      chart.seriesType,
      chart.contractType,
      chart.pair
    );
    const report = runQuantAnalysis({ chart, bars, meta });
    const activeInds =
      chart.indicators
        .filter((i) => i.visible)
        .map((i) => `${i.id.toUpperCase()}(${i.period || 'auto'})`)
        .join(', ') || 'None';

    if (!bars.length) {
      return {
        report,
        telemetry: `Symbol: ${chart.symbol} | Market: ${(chart.marketType || meta.marketType || 'spot').toUpperCase()} | Timeframe: ${chart.tf} | Chart Mode: ${chart.type} | Dock Tab: ${rightTab} | Feed Status: ${meta.status} (NO OHLCV BARS LOADED) | Active Indicators: ${activeInds}`,
      };
    }

    const last = bars[bars.length - 1];
    const specialistLines = report.specialists.map(
      (s) => `[${s.agent} · ${s.status}]: ${s.findings.join(' ')}`
    );
    const challengesLine = report.validationChallenges.length
      ? `Validation Challenges: ${report.validationChallenges.join(' ; ')}`
      : 'Validation Challenges: None flagged.';

    const batch9Lines: string[] = [];
    if (replayContextSummary) {
      batch9Lines.push(`Replay Context (STRICTLY HISTORICAL / NO LOOK-AHEAD): ${replayContextSummary}`);
    }
    if (journalContextSummary) {
      batch9Lines.push(`Trading Journal Summary: ${journalContextSummary}`);
    }
    if (intelligenceContextSummary) {
      batch9Lines.push(`Institutional Intelligence (Batch 10): ${intelligenceContextSummary}`);
      batch9Lines.push(
        'Batch 10 Evidence Policy: Organize findings across Specialist Roles (Technical, Structure, Order-Flow, Quant, Macro/Fundamental, Risk). Strictly separate: (1) Observed Facts, (2) Calculated Metrics, (3) AI Interpretation (Draft), (4) Unavailable/Stale Evidence, and (5) Uncertain Conclusions. Never fabricate prices, correlations, backtests, or events; never silently activate scripts or execute trades.'
      );
    }
    if (batch9Lines.length > 0 && !intelligenceContextSummary) {
      batch9Lines.push(
        'Integrity Policy: Strictly separate observed historical facts from interpretation, separate actual imported trades from hypothetical replay trades, NEVER fabricate trades or performance metrics, and treat all AI reviews/summaries as drafts until the user accepts them.'
      );
    }

    const telemetry = [
      `Symbol: ${chart.symbol} (${instOf(chart.symbol).name}) | Market: ${(meta.marketType || 'spot').toUpperCase()} | Series: ${chart.seriesType || 'kline'} | Timeframe: ${chart.tf} | Chart Mode: ${chart.type} | Dock Tab: ${rightTab}`,
      `Feed: ${meta.provider} (${meta.status}) | Layers: ${meta.layersLoaded?.join(' + ') || 'none'} | Timestamp Unit: ${report.dataQuality.timestampUnit} | Bars Loaded: ${bars.length} | Missing Base Bars: ${report.dataQuality.missingBarsDetected} | Incomplete Trailing: ${report.dataQuality.incompleteTrailingBar}`,
      `Volume Provenance: ${report.dataQuality.volumeProvenance} | Last Close=${fmtPx(last.c, chart.symbol)} O=${fmtPx(last.o, chart.symbol)} H=${fmtPx(last.h, chart.symbol)} L=${fmtPx(last.l, chart.symbol)} V=${last.v.toLocaleString()} (Quote=${last.quoteAssetVolume ?? 'N/A'}, Trades=${last.numberOfTrades ?? 'N/A'})`,
      `Active Indicators: ${activeInds}`,
      ...specialistLines,
      challengesLine,
      ...batch9Lines,
    ].join('\n');

    return { report, telemetry };
  };

  const sendPrompt = async (promptText: string) => {
    const q = promptText.trim();
    if (!q || streaming || !activeConv) return;

    const targetConvId = activeConv.id;
    const ts = new Date().toISOString().slice(11, 16);
    const wantsAction = /alert|notify|propose|watch|when|cross|rsi|vwap|bos|choch|sweep/i.test(q);
    const lb = bars[bars.length - 1];
    const dec = inferDecimalsFromSymbol(chart.symbol);
    const aiDraft = wantsAction
      ? buildAlertDraftProposalFromPrompt({
          text: q,
          defaultSymbol: chart.symbol,
          defaultMarket: adapter.getEffectiveMarket(chart.marketType),
          defaultTimeframe: chart.tf,
          lastPrice: lb?.c ?? null,
          knownSymbols: INSTRUMENTS.map((i) => i.symbol),
        })
      : null;

    const proposedAction = aiDraft
      ? {
          type: 'alert' as const,
          title: aiDraft.title,
          status: 'Pending Approval' as const,
          price: lb ? Number((lb.c).toFixed(dec)) : 0,
          rationale: aiDraft.rationale,
          guard: 'Confirmation-gated notification rule only (no auto-trading)',
          alertDraft: aiDraft.alert,
          unsupportedClauses: aiDraft.unsupportedClauses,
          validationErrors: aiDraft.validation.errors,
        }
      : wantsAction && bars.length > 0 && lb
        ? {
            type: 'alert' as const,
            title: `Create Price Alert · ${chart.symbol}`,
            status: 'Pending Approval' as const,
            price: Number((lb.c * 1.005).toFixed(dec)),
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
      toolUsed: bars.length ? `quant_agents(${chart.symbol}, ${chart.tf})` : 'adapter_status',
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
      const { report, telemetry } = buildQuantPayload();
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: q,
          requestedModel,
          history: priorHistory,
          chartContext: telemetry,
          quantReport: report,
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
                updateAssistantMsg((m) => {
                  let nextAction = m.proposedAction;
                  if (m.text.includes('```mevo-alert')) {
                    const parsed = buildAlertDraftProposalFromPrompt({
                      text: m.text,
                      defaultSymbol: chart.symbol,
                      defaultMarket: adapter.getEffectiveMarket(chart.marketType),
                      defaultTimeframe: chart.tf,
                      lastPrice: lb?.c ?? null,
                      knownSymbols: INSTRUMENTS.map((i) => i.symbol),
                    });
                    if (parsed) {
                      nextAction = {
                        type: 'alert',
                        title: parsed.title,
                        status: 'Pending Approval',
                        price: lb ? Number(lb.c.toFixed(dec)) : 0,
                        rationale: parsed.rationale,
                        guard: 'Confirmation-gated notification rule only (no auto-trading)',
                        alertDraft: parsed.alert,
                        unsupportedClauses: parsed.unsupportedClauses,
                        validationErrors: parsed.validation.errors,
                      };
                    }
                  }
                  return {
                    ...m,
                    streaming: false,
                    toolUsed: null,
                    proposedAction: nextAction,
                  };
                });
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

  const externalHandlersRef = useRef({ onConsumeExternalPrompt, sendPrompt });
  externalHandlersRef.current = { onConsumeExternalPrompt, sendPrompt };

  useEffect(() => {
    if (open && externalPrompt) {
      externalHandlersRef.current.onConsumeExternalPrompt();
      void externalHandlersRef.current.sendPrompt(externalPrompt);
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
    const modeLabelMap: Partial<Record<ChartConfig['type'], string>> = {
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
        label: '8-Agent Quant Audit',
        prompt: `Run a full 8-specialist quantitative audit on ${sym} (${tf}, ${modeLabel} mode): separate observed metrics vs interpretation, cite exact p-value, walk-forward OOS Sharpe/DD, structure (BOS/CHoCH/FVG), and validation challenges.`,
        featured: true,
      },
      {
        label: 'Walk-Forward Backtest',
        prompt: `Evaluate the walk-forward out-of-sample backtest for ${sym} (${tf}) with next-bar-open execution, 13 bps round-trip friction, and check for overfitting or regime instability.`,
        featured: false,
      },
      { ...modeChip, featured: false },
    ];

    const extra = [
      {
        label: 'Market Structure (BOS/FVG)',
        prompt: `Inspect causal swing structure, BOS/CHoCH breaks, unmitigated FVGs, and active Order Blocks on ${sym} (${tf}).`,
      },
      {
        label: 'VWAP & Volume Profile',
        prompt: `Analyze UTC Session VWAP bands, Range-Weighted Volume Profile (POC/VAH/VAL), and 20-bar taker delta on ${sym} (${tf}).`,
      },
      {
        label: 'Macro & Fundamental Context',
        prompt: `Evaluate upcoming macroeconomic calendar releases and fundamental valuation metrics (real yields, CPI, funding rates, supply dynamics) for ${sym}.`,
      },
      { ...responseChip },
      {
        label: 'Summarise replay session',
        prompt: `Draft a concise research summary of the current historical replay context on ${sym} (${tf}). Clearly distinguish observed historical facts from hypotheses, note any gaps or indicator warmup limits, and do not invent trades.`,
      },
      {
        label: 'Audit journal mistakes',
        prompt: `Review my Trading Journal summary and highlight recurring mistakes, risk-management patterns, or small-sample warnings. Keep actual imported and hypothetical replay trades strictly separated. Draft recommendations only.`,
      },
      {
        label: 'Compare strategy journal stats',
        prompt: `Draft a comparison of strategy, timeframe, and actual vs hypothetical performance strictly from the provided Trading Journal telemetry. Explicitly state data limitations where sample size is small.`,
      },
      {
        label: 'Audit market regime & evidence',
        prompt: `Audit the current causal market regime, multi-timeframe alignment, data quality, and evidence records for ${sym} (${tf}). Separate observed facts, calculated metrics, interpretation, missing evidence, and uncertain conclusions across specialist roles.`,
      },
      {
        label: 'Cross-market correlation check',
        prompt: `Review cross-market correlation, relative strength, and breadth context for ${sym} (${tf}). Flag any missing/unaligned timestamps or small-sample limitations. Draft analysis only.`,
      },
      {
        label: 'Draft research package report',
        prompt: `Draft a structured institutional research package summary for ${sym} (${tf}) referencing the active regime, data quality state, evidence snapshots, and methodology limitations.`,
      },
      {
        label: 'Build indicator from prompt',
        prompt: `Draft a causal //@version=1 MEVO Script indicator for ${sym} (${tf}) with zero look-ahead risk and explain inputs, calculations, and repaint considerations.`,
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
                {onOpenIntelligence && (
                  <button type="button"
                    onClick={onOpenIntelligence}
                    title="Open Institutional Intelligence Hub"
                    style={{ color: 'var(--accent-purple)', fontSize: 11.5, fontWeight: 500 }}
                  >
                    ◆ Intel
                  </button>
                )}
                <button type="button" onClick={() => setHistoryOpen((v) => !v)} title="Conversation History">
                  Hist
                </button>
                <button type="button" onClick={createNewConversation} title="New Conversation">
                  + New
                </button>
                <button type="button" onClick={onMinimize} title="Minimize to Dock Pill">
                  −
                </button>
                <button type="button" onClick={onClose} title="Close (Esc)">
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
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-primary)' }}>
                {authed ? (role === 'operator' ? 'OPERATOR · LOCAL' : 'ANALYST (READ-ONLY)') : 'PUBLIC'}
              </span>
            </div>

            <div className="mai-ctrl-row">
              <button type="button" className={`mai-pill ${autoSync ? 'on' : ''}`} onClick={() => setAutoSync((v) => !v)}>
                Auto-Sync: {autoSync ? 'ON' : 'OFF'}
              </button>
              <button type="button" className={`mai-pill ${detailMode === 'summary' ? 'on' : ''}`} onClick={() => setDetailMode('summary')}>
                Summary
              </button>
              <button type="button" className={`mai-pill ${detailMode === 'full' ? 'on' : ''}`} onClick={() => setDetailMode('full')}>
                Explain in Full
              </button>
              <button type="button" className="mai-pill" onClick={() => setAuthed((v) => !v)} style={{ marginLeft: 'auto' }}>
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
              <button type="button"
                onClick={() => setRole((r) => (r === 'operator' ? 'analyst' : 'operator'))}
                style={{ fontSize: 11, fontWeight: 600, color: '#60A5FA', textDecoration: 'underline' }}
              >
                Switch Role
              </button>
            )}
          </div>

          <div className="mai-body">
            {activeConv?.messages.map((m, idx) => {
              const ents = m.role === 'assistant' ? extractEntities(m.text, adapter) : [];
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
                  <div className="mai-prose">
                    {formatMessageContent(m.text, onOpenScriptStudio, onToast)}
                    {m.streaming && <span className="mai-cursor" />}
                  </div>
                  {m.isContext && (
                    <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                      <button type="button"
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
                      <button type="button"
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
                        <button type="button" key={sym} className="mai-entity-pill" onClick={() => onJumpSymbol(sym)}>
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
                      <div style={{ color: 'var(--text-secondary)', marginBottom: 4 }}>{act.rationale}</div>
                      {act.unsupportedClauses && act.unsupportedClauses.length > 0 && (
                        <div style={{ fontSize: 11.5, color: '#FDE68A', marginBottom: 4 }}>
                          ⚠ Unsupported: {act.unsupportedClauses.join(' ')}
                        </div>
                      )}
                      {act.validationErrors && act.validationErrors.length > 0 && (
                        <div style={{ fontSize: 11.5, color: '#FCA5A5', marginBottom: 4 }}>
                          ✕ Validation: {act.validationErrors.join(' ')}
                        </div>
                      )}
                      <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                        Guard: {act.guard} · brokerExecutionSent: false
                      </div>
                      {act.status === 'Pending Approval' ? (
                        <div className="mai-action-btns">
                          <button type="button"
                            className="approve"
                            disabled={Boolean(act.validationErrors && act.validationErrors.length > 0)}
                            onClick={() => {
                              const ticket = 'ALT-' + Math.random().toString(36).slice(2, 7).toUpperCase();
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
                              if (act.alertDraft && onApproveStructuredAlert) {
                                onApproveStructuredAlert(act.alertDraft);
                              } else {
                                onApproveAlert(chart.symbol, act.price);
                              }
                            }}
                          >
                            Confirm &amp; Activate
                          </button>
                          {act.alertDraft && onOpenAlertBuilderDraft && (
                            <button type="button"
                              onClick={() => {
                                onOpenAlertBuilderDraft(act.alertDraft!);
                              }}
                            >
                              Inspect in Builder
                            </button>
                          )}
                          <button type="button"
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
                          <button type="button"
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
                          <div style={{ marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--bull)' }}>
                            Ticket: {act.ticket}
                          </div>
                        )
                      )}
                    </div>
                  )}
                  {m.role === 'assistant' && !m.streaming && (
                    <div className="mai-msg-actions">
                      <button type="button"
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
                      <button type="button"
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
                      {(() => {
                        const codeMatch = m.text.match(/```(?:mevoscript|pine|pinescript)?\s*([\s\S]*?)```/);
                        const detectedCode = codeMatch
                          ? codeMatch[1].trim()
                          : m.text.includes('//@version=1')
                            ? m.text.trim()
                            : null;
                        if (!detectedCode || !onOpenScriptStudio) return null;
                        return (
                          <button type="button"
                            style={{
                              color: '#2EC4B6',
                              borderColor: 'rgba(46,196,182,0.4)',
                              fontWeight: 600,
                            }}
                            onClick={() => {
                              onOpenScriptStudio(detectedCode);
                              onToast('Loaded indicator into MEVO Script Studio');
                            }}
                            title="Open script in MEVO Script Studio"
                          >
                            λ Open in Studio
                          </button>
                        );
                      })()}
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
              <button type="button" onClick={() => setAttachment(null)} style={{ color: 'var(--bear)' }}>
                Discard
              </button>
            </div>
          )}

          <div className="mai-composer-shell">
            <div className="mai-qchips">
              {primaryChips.map((ch) => (
                <button type="button"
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
                  <button type="button"
                    key={ch.label}
                    className="mai-qchip"
                    onClick={() => sendPrompt(ch.prompt)}
                    title={ch.prompt}
                  >
                    <span>{ch.label}</span>
                  </button>
                ))}
              <button type="button"
                className="mai-qchip more"
                onClick={() => setShowMoreChips((v) => !v)}
              >
                {showMoreChips ? 'Less ⌃' : `+${extraChips.length} more ⌄`}
              </button>
            </div>

            <div className="mai-card-stack">
              <div className="mai-card-subbar">
                <button type="button"
                  className="mai-subbar-btn"
                  onClick={() => {
                    createNewConversation();
                    setModeOpen(false);
                    textareaRef.current?.focus();
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <title>New chat</title>
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                  </svg>
                  <span>New chat</span>
                </button>
                <button type="button"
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
                    <title>Test strategy</title>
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
                          <button type="button"
                            onClick={() => void fetchConnectedModels(true)}
                            style={{ padding: '2px 6px', fontSize: 11, fontFamily: 'var(--font-mono)' }}
                            title="Refresh connected AI models"
                          >
                            {modelsLoading ? '…' : '↻ Refresh'}
                          </button>
                        </div>

                        <button type="button"
                          className={`mai-model-row ${selectedModelId === 'auto' ? 'active' : ''}`}
                          onClick={() => {
                            setSelectedModelId('auto');
                            setModeOpen(false);
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                            <span className="mai-model-dot auto" />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <strong style={{ fontSize: 12.5, fontWeight: 600 }}>Auto</strong>
                                <span className="mai-model-badge">TASK ROUTER</span>
                              </div>
                              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.4, marginTop: 2 }}>
                                Chooses the best model for the current task
                              </div>
                            </div>
                          </div>
                          {selectedModelId === 'auto' && <span style={{ color: 'var(--brass-bright)', fontWeight: 700 }}>✓</span>}
                        </button>

                        {connectedModels.length > 0 ? (
                          connectedModels.map((model) => (
                            <button type="button"
                              key={model.id}
                              className={`mai-model-row ${selectedModelId === model.id ? 'active' : ''}`}
                              onClick={() => {
                                setSelectedModelId(model.id);
                                setModeOpen(false);
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                                <span className="mai-model-dot" />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                    <strong style={{ fontSize: 12.5, fontWeight: 600 }}>{model.label}</strong>
                                    <span className="mai-model-badge">{model.badge}</span>
                                  </div>
                                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.4, marginTop: 2 }}>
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
                    <button type="button"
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
                        <title>Attach file</title>
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </button>

                    <button type="button"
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
                        <title>Select model</title>
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    {streaming ? (
                      <button type="button" className="mai-stop-sq" onClick={stopStream} title="Stop generation">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                          <title>Stop generation</title>
                          <rect x="6" y="6" width="12" height="12" rx="2" />
                        </svg>
                      </button>
                    ) : inputVal.trim().length > 0 ? (
                      <>
                        <button type="button"
                          className={`mai-mic-btn ${listening ? 'listening' : ''}`}
                          onClick={handleMicToggle}
                          title="Voice Dictation"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                            <title>Voice dictation</title>
                            <rect x="9" y="3" width="6" height="11" rx="3" />
                            <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
                          </svg>
                        </button>
                        <button type="button"
                          className="mai-send-arrow"
                          onClick={() => sendPrompt(inputVal)}
                          title="Send (Enter)"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                            <title>Send prompt</title>
                            <path d="M12 19V5M5 12l7-7 7 7" />
                          </svg>
                        </button>
                      </>
                    ) : (
                      <button type="button"
                        className={`mai-mic-btn ${listening ? 'listening' : ''}`}
                        onClick={handleMicToggle}
                        title="Voice Dictation"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <title>Voice dictation</title>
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
                <button type="button" onClick={() => setHistoryOpen(false)}>✕</button>
              </div>
              <input
                value={histSearch}
                onChange={(e) => setHistSearch(e.target.value)}
                placeholder="Search threads by title or symbol…"
              />
              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {filteredHistory.length ? (
                  filteredHistory.map((x) => (
                    /* biome-ignore lint/a11y/useSemanticElements: history row wraps nested rename and delete buttons */
                    <div
                      key={x.id}
                      role="button"
                      tabIndex={0}
                      className={`mai-hist-item ${x.id === activeConv?.id ? 'active' : ''}`}
                      onClick={() => {
                        if (editingHistId === x.id) return;
                        setActiveConvId(x.id);
                        setHistoryOpen(false);
                      }}
                      onKeyDown={(e) => {
                        if (editingHistId === x.id) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setActiveConvId(x.id);
                          setHistoryOpen(false);
                        }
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
                            style={{ flex: 1, padding: '4px 8px', fontSize: 12.5 }}
                            ref={(el) => {
                              if (el && document.activeElement !== el) el.focus();
                            }}
                          />
                          <button type="button"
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
                                fontSize: 12.5,
                                color: 'var(--text-primary)',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {x.title}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {x.symbol || ''} · {x.messages.length} msgs · {x.updatedAt}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingHistId(x.id);
                                setEditHistTitle(x.title);
                              }}
                              title="Rename"
                            >
                              ✎
                            </button>
                            <button type="button"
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
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: 12 }}>No matching conversations.</div>
                )}
              </div>
            </div>
          )}
        </aside>
      )}

      {!open && minimized && (
        <button type="button" className="mai-dock-pill" onClick={onRestore} title="Restore MEVO AI Copilot">
          <span className="mai-dock-dot" />
          <span>MEVO AI</span>
        </button>
      )}
    </>
  );
};
