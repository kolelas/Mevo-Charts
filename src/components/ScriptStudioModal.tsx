/**
 * MEVO Script Studio — Complete Custom Indicator Development Environment
 * 
 * Includes:
 * - Script Explorer with Search, Folders, Favorites, Duplicate, Delete, Import/Export
 * - CodeMirror 6 Custom Language Editor with syntax highlighting and linting
 * - Repaint & Causality Audit engine
 * - Interactive Live Chart Preview canvas
 * - Live Script Parameter Inspector
 * - Standard Library Documentation Reference
 * - MEVO AI Script Assistant with draft compiler gate
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Bar, ChartConfig, IndicatorConfig } from '../types/mevo';
import { scriptLibrary } from '../engine/scriptStorage';
import { compileMevoScript, executeMevoScript } from '../engine/mevoscript/runtime';
import { formatMevoScript, STARTER_SCRIPTS } from '../engine/mevoscript/examples';
import { MEVO_SCRIPT_DOCS } from '../engine/mevoscript/stdlib';
import { canvasFont } from '../engine/typography';
import type { CompiledScript, SavedScriptRecord, ScriptExecutionResult } from '../engine/mevoscript/types';
import { MevoCodeEditor } from './MevoCodeEditor';

export interface ScriptStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeChart?: ChartConfig;
  activeBars?: Bar[];
  onApplyScriptToChart?: (indicatorConfig: IndicatorConfig) => void;
  initialScriptId?: string;
  initialScriptSource?: string;
  headerDockActions?: React.ReactNode;
}

type StudioTab = 'diagnostics' | 'preview' | 'parameters' | 'docs' | 'ai';
type FolderFilter = 'all' | 'favorites' | 'starters' | 'user' | 'migrated';

export const ScriptStudioModal: React.FC<ScriptStudioModalProps> = ({
  isOpen,
  onClose,
  activeChart,
  activeBars = [],
  onApplyScriptToChart,
  initialScriptId,
  initialScriptSource,
  headerDockActions,
}) => {
  // Script Library State
  const [scripts, setScripts] = useState<SavedScriptRecord[]>(() => scriptLibrary.loadScripts());
  const [activeScriptId, setActiveScriptId] = useState<string>(() => {
    if (initialScriptId) return initialScriptId;
    const all = scriptLibrary.loadScripts();
    return all[0]?.id || STARTER_SCRIPTS[0].id;
  });

  // Editor & Compilation State
  const [sourceCode, setSourceCode] = useState<string>('');
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [isAiDraft, setIsAiDraft] = useState<boolean>(false);
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [compiled, setCompiled] = useState<CompiledScript | null>(null);
  const [execResult, setExecResult] = useState<ScriptExecutionResult | null>(null);
  const [paramOverrides, setParamOverrides] = useState<Record<string, number | string | boolean>>({});

  // UI state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [folderFilter, setFolderFilter] = useState<FolderFilter>('all');
  const [activeBottomTab, setActiveBottomTab] = useState<StudioTab>('diagnostics');
  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);
  const [docSearchQuery, setDocSearchQuery] = useState<string>('');
  const [docCategoryFilter, setDocCategoryFilter] = useState<string>('all');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // AI Assistant State
  const [aiPrompt, setAiPrompt] = useState<string>('');
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiMessages, setAiMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string; draftScript?: string }>>([]);

  const liveCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeScriptIdRef = useRef(activeScriptId);
  activeScriptIdRef.current = activeScriptId;

  // Load active script into editor
  useEffect(() => {
    if (!isOpen) return;
    const all = scriptLibrary.loadScripts();
    setScripts(all);

    if (initialScriptSource) {
      setSourceCode(initialScriptSource);
      setIsDirty(true);
      setIsAiDraft(true);
      const c = compileMevoScript(initialScriptSource);
      setCompiled(c);
      return;
    }

    setIsAiDraft(false);
    const targetId = initialScriptId || activeScriptIdRef.current;
    const target = all.find((s) => s.id === targetId) || all[0];
    if (target) {
      setActiveScriptId(target.id);
      setSourceCode(target.source);
      setIsDirty(false);
      setParamOverrides(target.inputs || {});
      const c = compileMevoScript(target.source);
      setCompiled(c);
    }
  }, [isOpen, initialScriptId, initialScriptSource]);

  // Compile whenever sourceCode changes
  useEffect(() => {
    if (!sourceCode) return;
    const c = compileMevoScript(sourceCode);
    setCompiled(c);

    // Run execution against active chart bars (or mock sample bars if none)
    const sampleBars = activeBars.length > 5 ? activeBars : generateSampleBars();
    const res = executeMevoScript(c, sampleBars, paramOverrides, {
      symbol: activeChart?.symbol || 'BTCUSDT',
      mintick: 0.01,
    });
    setExecResult(res);
  }, [sourceCode, activeBars, paramOverrides, activeChart?.symbol]);

  // Handle source changes in CodeMirror
  const handleCodeChange = (newCode: string) => {
    setSourceCode(newCode);
    setIsDirty(true);
  };

  // Current active script object
  const currentScript = useMemo(() => {
    return scripts.find((s) => s.id === activeScriptId) || null;
  }, [scripts, activeScriptId]);

  // Filtered scripts list
  const filteredScripts = useMemo(() => {
    return scripts.filter((s) => {
      const matchSearch =
        s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (s.folder && s.folder.toLowerCase().includes(searchQuery.toLowerCase()));

      if (!matchSearch) return false;

      if (folderFilter === 'favorites') return Boolean(s.isFavorite);
      if (folderFilter === 'starters') return Boolean(s.isStarter);
      if (folderFilter === 'user') return !s.isStarter && s.folder !== 'Migrated Presets';
      if (folderFilter === 'migrated') return s.folder === 'Migrated Presets';

      return true;
    });
  }, [scripts, searchQuery, folderFilter]);

  // Actions
  const handleSave = (): string => {
    if (isAiDraft || !currentScript || currentScript.isStarter) {
      const created = scriptLibrary.createScript(
        compiled?.name || 'Custom Indicator',
        currentScript?.isStarter
          ? `Forked from ${currentScript.name}`
          : 'Custom indicator saved from MEVO Script Studio',
        compiled?.overlay ?? false,
        sourceCode
      );
      const updated = scriptLibrary.saveScript({
        ...created,
        inputs: paramOverrides,
      });
      setScripts(scriptLibrary.loadScripts());
      setActiveScriptId(updated.id);
      setIsAiDraft(false);
      setIsDirty(false);
      flashStatus(`Saved as "${updated.name}"`);
      return updated.id;
    }

    scriptLibrary.saveScript({
      ...currentScript,
      source: sourceCode,
      inputs: paramOverrides,
      overlay: compiled?.overlay ?? currentScript.overlay,
      name: compiled?.name || currentScript.name,
    });
    setScripts(scriptLibrary.loadScripts());
    setIsDirty(false);
    flashStatus('Script saved successfully');
    return currentScript.id;
  };

  const handleFormat = () => {
    const formatted = formatMevoScript(sourceCode);
    setSourceCode(formatted);
    setIsDirty(true);
    flashStatus('Code formatted');
  };

  const handleRevert = () => {
    if (!currentScript) return;
    setSourceCode(currentScript.source);
    setIsDirty(false);
    flashStatus('Reverted to saved version');
  };

  const handleNewScript = () => {
    const created = scriptLibrary.createScript(
      'New Indicator',
      'Custom indicator created in MEVO Script Studio',
      false
    );
    const all = scriptLibrary.loadScripts();
    setScripts(all);
    setActiveScriptId(created.id);
    flashStatus('Created new indicator');
  };

  const handleDuplicate = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const cloned = scriptLibrary.duplicateScript(id);
    if (cloned) {
      setScripts(scriptLibrary.loadScripts());
      setActiveScriptId(cloned.id);
      flashStatus('Duplicated indicator');
    }
  };

  const handleDelete = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const ok = scriptLibrary.deleteScript(id);
    if (ok) {
      const all = scriptLibrary.loadScripts();
      setScripts(all);
      if (activeScriptId === id) {
        setActiveScriptId(all[0]?.id || STARTER_SCRIPTS[0].id);
      }
      flashStatus('Deleted script');
    }
  };

  const handleToggleFavorite = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    scriptLibrary.toggleFavorite(id);
    setScripts(scriptLibrary.loadScripts());
  };

  const handleApplyToChart = () => {
    if (!compiled || !compiled.isValid) {
      setActiveBottomTab('diagnostics');
      flashStatus('Cannot apply script with compiler errors');
      return;
    }

    // Auto-save on apply and use the resulting ID (handles forked starter/AI drafts)
    const savedId = handleSave();

    const scriptUid = `ms_${savedId}_${Date.now().toString(36).slice(2, 6)}`;
    const indConfig: IndicatorConfig = {
      uid: scriptUid,
      id: `mevo_${savedId}`,
      period: Number(paramOverrides['len'] || paramOverrides['length'] || 14),
      color: compiled.plots[0]?.color || '#2EC4B6',
      width: compiled.plots[0]?.lineWidth || 1.4,
      visible: true,
      kind: 'mevo-script',
      scriptId: savedId,
      scriptName: compiled.name || currentScript?.name || 'MEVO Script',
      scriptSource: sourceCode,
      scriptLangVersion: compiled.version || '1.0',
      scriptOverlay: compiled.overlay,
      params: { ...paramOverrides },
    };

    if (onApplyScriptToChart) {
      onApplyScriptToChart(indConfig);
      flashStatus(`Applied "${compiled.name}" to active chart`);
    }
  };

  const handleExportJson = () => {
    if (!currentScript) return;
    const jsonStr = scriptLibrary.exportScriptToJson({
      ...currentScript,
      source: sourceCode,
      inputs: paramOverrides,
    });
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentScript.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.mevo.json`;
    a.click();
    URL.revokeObjectURL(url);
    flashStatus('Exported script JSON');
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (!text) return;
      const res = scriptLibrary.importScriptFromJson(text);
      if (res.success && res.script) {
        setScripts(scriptLibrary.loadScripts());
        setActiveScriptId(res.script.id);
        flashStatus(`Imported "${res.script.name}"`);
      } else {
        flashStatus(res.error || 'Failed to import script');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const flashStatus = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage(null);
    }, 3000);
  };

  // ============================================================
  // Live Canvas Rendering in Studio
  // ============================================================
  useEffect(() => {
    if (activeBottomTab !== 'preview' || !liveCanvasRef.current || !execResult) return;
    const canvas = liveCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    // Background
    ctx.fillStyle = '#090E1B';
    ctx.fillRect(0, 0, width, height);

    const bars = activeBars.length > 5 ? activeBars : generateSampleBars();
    const n = bars.length;
    if (n === 0) return;

    // Grid lines
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 60) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const stepX = width / Math.max(1, n);

    if (execResult.plots.length === 0) {
      ctx.fillStyle = '#64748B';
      ctx.font = canvasFont(500, 12, 'sans');
      ctx.fillText('No plot(...) calls emitted by this script', width / 2 - 100, height / 2);
      return;
    }

    // Determine value range for scaling
    let pMin = Infinity;
    let pMax = -Infinity;

    if (execResult.indicatorMeta.overlay) {
      for (const b of bars) {
        if (b.l < pMin) pMin = b.l;
        if (b.h > pMax) pMax = b.h;
      }
    }

    for (const plot of execResult.plots) {
      for (const v of plot.values) {
        if (v != null && Number.isFinite(v)) {
          if (v < pMin) pMin = v;
          if (v > pMax) pMax = v;
        }
      }
    }

    if (!Number.isFinite(pMin) || !Number.isFinite(pMax) || pMax <= pMin) {
      pMin = 0;
      pMax = 100;
    }

    const pad = (pMax - pMin) * 0.08;
    const yMin = pMin - pad;
    const yMax = pMax + pad;
    const yRange = yMax - yMin;

    const yToPx = (val: number) => height - ((val - yMin) / yRange) * height;

    // Draw candles if overlay
    if (execResult.indicatorMeta.overlay) {
      for (let i = 0; i < n; i++) {
        const b = bars[i];
        const x = i * stepX + stepX * 0.5;
        const oY = yToPx(b.o);
        const cY = yToPx(b.c);
        const hY = yToPx(b.h);
        const lY = yToPx(b.l);
        const isUp = b.c >= b.o;

        ctx.strokeStyle = isUp ? '#2EC4B6' : '#E05A5A';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, hY);
        ctx.lineTo(x, lY);
        ctx.stroke();

        ctx.fillStyle = isUp ? '#2EC4B6' : '#E05A5A';
        const bodyTop = Math.min(oY, cY);
        const bodyH = Math.max(2, Math.abs(cY - oY));
        ctx.fillRect(x - Math.max(1, stepX * 0.35), bodyTop, Math.max(2, stepX * 0.7), bodyH);
      }
    }

    // Draw Hlines
    for (const hl of execResult.hlines) {
      const y = yToPx(hl.price);
      ctx.strokeStyle = hl.color || '#64748B';
      ctx.lineWidth = hl.lineWidth || 1;
      ctx.setLineDash(hl.linestyle === 'dashed' ? [4, 4] : hl.linestyle === 'dotted' ? [2, 2] : []);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = hl.color || '#64748B';
      ctx.font = canvasFont(500, 11, 'mono');
      ctx.fillText(`${hl.title || ''} ${hl.price}`, 10, y - 3);
    }

    // Draw Plots
    for (const plot of execResult.plots) {
      ctx.strokeStyle = plot.color || '#2563EB';
      ctx.lineWidth = plot.lineWidth || 1.4;

      if (plot.style === 'histogram' || plot.style === 'columns') {
        const zeroY = yToPx(0);
        for (let i = 0; i < n; i++) {
          const v = plot.values[i];
          if (v == null) continue;
          const x = i * stepX + stepX * 0.5;
          const y = yToPx(v);
          ctx.fillStyle = plot.colors?.[i] || (v >= 0 ? '#2EC4B6' : '#E05A5A');
          const colW = Math.max(2, stepX * 0.6);
          ctx.fillRect(x - colW / 2, Math.min(zeroY, y), colW, Math.abs(y - zeroY));
        }
      } else {
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < n; i++) {
          const v = plot.values[i];
          if (v == null) {
            started = false;
            continue;
          }
          const x = i * stepX + stepX * 0.5;
          const y = yToPx(v);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            if (plot.style === 'stepline') {
              ctx.lineTo(x, yToPx(plot.values[i - 1] ?? v));
            }
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }
    }

    // Draw Markers
    for (const m of execResult.markers) {
      const x = m.barIndex * stepX + stepX * 0.5;
      const y = yToPx(m.price);
      ctx.fillStyle = m.color;
      ctx.beginPath();
      if (m.shape === 'triangle_up') {
        ctx.moveTo(x, y + 14);
        ctx.lineTo(x - 5, y + 22);
        ctx.lineTo(x + 5, y + 22);
      } else {
        ctx.moveTo(x, y - 14);
        ctx.lineTo(x - 5, y - 22);
        ctx.lineTo(x + 5, y - 22);
      }
      ctx.fill();

      if (m.text) {
        ctx.font = '10px monospace';
        ctx.fillStyle = m.color;
        ctx.fillText(m.text, x - 10, m.shape === 'triangle_up' ? y + 32 : y - 26);
      }
    }
  }, [activeBottomTab, execResult, activeBars]);

  // ============================================================
  // MEVO AI Script Assistant Integration
  // ============================================================
  const handleSendAiPrompt = async (presetText?: string) => {
    const promptToSend = (presetText || aiPrompt).trim();
    if (!promptToSend || aiLoading) return;

    setAiLoading(true);
    setAiPrompt('');
    const newMessages = [...aiMessages, { role: 'user' as const, text: promptToSend }];
    setAiMessages(newMessages);

    const trimmedUserPrompt =
      promptToSend.length > 3_400 ? `${promptToSend.slice(0, 3_400)}...` : promptToSend;
    const boundedSource =
      sourceCode.length > 11_500 ? sourceCode.slice(0, 11_500) : sourceCode;
    const chartContext = activeChart
      ? `MEVO Script Studio | Symbol: ${activeChart.symbol} | Timeframe: ${activeChart.tf} | Bars Loaded: ${activeBars.length}`
      : 'MEVO Script Studio';

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: `You are MEVO Script AI Assistant helping with MEVO Script v1.0.
Always format generated or modified MEVO Script code blocks strictly inside \`\`\`mevoscript ... \`\`\` fences so the user can load them directly into the editor.
The user's current editor script is attached.

User request:
${trimmedUserPrompt}`,
          requestedModel: 'auto',
          history: [],
          chartContext,
          attachmentText: boundedSource
            ? `Current editor script (MEVO Script v1.0):\n\`\`\`mevoscript\n${boundedSource}\n\`\`\``
            : '',
        }),
      });

      if (!res.ok || !res.body) {
        let errText = `AI request failed (HTTP ${res.status})`;
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson.error) errText = errJson.error;
        } catch {
          if (res.statusText) errText = `AI request failed: ${res.statusText}`;
        }
        throw new Error(errText);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let assistantText = '';
      let streamError: string | null = null;
      let streamDone = false;

      const processLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) return;
        const dataStr = line.slice(5).trim();
        if (!dataStr) return;
        try {
          const evt = JSON.parse(dataStr) as {
            type?: string;
            text?: string;
            message?: string;
          };
          if (evt.type === 'delta' && evt.text) {
            assistantText += evt.text;
            setAiMessages([...newMessages, { role: 'assistant', text: assistantText }]);
          } else if (evt.type === 'error') {
            streamError = evt.message || 'AI stream interrupted.';
          } else if (evt.type === 'done') {
            streamDone = true;
          }
        } catch {
          // ignore non-json keepalive or malformed event
        }
      };

      while (!streamDone) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
          if (streamDone) break;
        }
      }

      if (buffer.trim() && !streamDone) {
        processLine(buffer);
      }

      if (streamError) {
        const finalText = assistantText
          ? `${assistantText}\n\n**Error:** ${streamError}`
          : `Error from AI service: ${streamError}`;
        setAiMessages([...newMessages, { role: 'assistant', text: finalText }]);
        return;
      }

      // Check if response contains a mevoscript code block
      const match = assistantText.match(/```(?:mevoscript|pine|pinescript)?\s*([\s\S]*?)```/);
      const draftScript = match ? match[1].trim() : undefined;

      setAiMessages([
        ...newMessages,
        {
          role: 'assistant',
          text: assistantText || 'No response text received from AI service.',
          draftScript,
        },
      ]);
    } catch (err) {
      setAiMessages([
        ...newMessages,
        {
          role: 'assistant',
          text: `Error connecting to AI: ${err instanceof Error ? err.message : String(err)}`,
        },
      ]);
    } finally {
      setAiLoading(false);
    }
  };

  const handleLoadAiDraft = (draft: string) => {
    // Validate through compiler before loading
    const c = compileMevoScript(draft);
    setSourceCode(draft);
    setIsAiDraft(true);
    setIsDirty(true);
    setActiveBottomTab('diagnostics');
    flashStatus(c.isValid ? 'Loaded AI draft into editor' : 'Loaded AI draft (compiler found issues to review)');
  };

  // Filter docs
  const filteredDocs = useMemo(() => {
    return MEVO_SCRIPT_DOCS.filter((d) => {
      if (docCategoryFilter !== 'all' && d.category !== docCategoryFilter) return false;
      if (!docSearchQuery) return true;
      const q = docSearchQuery.toLowerCase();
      return (
        d.name.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.signature.toLowerCase().includes(q)
      );
    });
  }, [docSearchQuery, docCategoryFilter]);

  if (!isOpen) return null;

  return (
    <div className="mevo-module-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3">
      <div className="flex h-[92vh] w-[95vw] max-w-[1550px] flex-col rounded-lg border border-slate-700/80 bg-[#070B16] shadow-2xl overflow-hidden text-slate-200">
        {/* Top Control Bar */}
        <div className="flex h-12 items-center justify-between border-b border-slate-800 bg-[#090E1B] px-4 text-[12.5px] select-none">
          {/* Title & Name */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded bg-teal-500/20 text-teal-400 font-bold text-xs">
                λ
              </span>
              <span className="font-semibold tracking-wide text-white text-[13px]">MEVO SCRIPT STUDIO</span>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-mono tabular-nums text-teal-400">
                v1.0
              </span>
            </div>

            <div className="h-4 w-px bg-slate-700" />

            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-100 text-[13px]">{currentScript?.name || 'Untitled'}</span>
              {isDirty && (
                <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" title="Unsaved changes" />
              )}
              <span className="rounded bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-300">
                {compiled?.overlay ? 'Overlay' : 'Sub-Pane'}
              </span>
            </div>
          </div>

          {/* Compilation & Repaint Status Badges */}
          <div className="flex items-center gap-2">
            {compiled ? (
              compiled.isValid ? (
                <div className="flex items-center gap-1.5 rounded bg-emerald-950/80 border border-emerald-500/40 px-2 py-1 text-emerald-400 font-mono text-[11px]">
                  <span>✓</span>
                  <span>Compiled OK</span>
                  {compiled.diagnostics.length > 0 && (
                    <span className="text-amber-400">({compiled.diagnostics.length} hints)</span>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-1.5 rounded bg-rose-950/80 border border-rose-500/40 px-2 py-1 text-rose-400 font-mono text-[11px]">
                  <span>⚠</span>
                  <span>
                    {compiled.diagnostics.filter((d) => d.severity === 'error').length} Error(s)
                  </span>
                </div>
              )
            ) : null}

            {compiled?.repaintAudit && (
              <div
                className={`flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] ${
                  compiled.repaintAudit.rating === 'CONFIRMED_CAUSAL'
                    ? 'border-teal-500/40 bg-teal-950/60 text-teal-400'
                    : compiled.repaintAudit.rating === 'DEVELOPING_CURRENT_BAR'
                    ? 'border-blue-500/40 bg-blue-950/60 text-blue-400'
                    : compiled.repaintAudit.rating === 'DELAYED_CONFIRMATION'
                    ? 'border-purple-500/40 bg-purple-950/60 text-purple-400'
                    : 'border-rose-500/40 bg-rose-950/60 text-rose-400'
                }`}
                title={compiled.repaintAudit.summary}
              >
                <span>{compiled.repaintAudit.rating === 'CONFIRMED_CAUSAL' ? '🛡' : '⏱'}</span>
                <span>{compiled.repaintAudit.rating}</span>
              </div>
            )}

            <div className="h-4 w-px bg-slate-700 mx-1" />

            <div className="text-[11px] font-mono text-slate-400">
              Ln {cursorPos.line}, Col {cursorPos.col}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-1.5">
            <button type="button"
              onClick={handleFormat}
              className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200 transition-colors"
              title="Format source code (indentation, spacing)"
            >
              Format
            </button>

            <button type="button"
              onClick={handleSave}
              className={`rounded px-3 py-1 font-medium transition-colors ${
                isDirty
                  ? 'bg-teal-500 text-slate-950 hover:bg-teal-400 font-semibold'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
              title="Save script (Ctrl+S)"
            >
              Save
            </button>

            <button type="button"
              onClick={handleRevert}
              disabled={!isDirty}
              className="rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 px-2.5 py-1 text-slate-300 transition-colors"
              title="Revert unsaved edits"
            >
              Revert
            </button>

            <button type="button"
              onClick={() => setShowHistoryModal(!showHistoryModal)}
              className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-300 transition-colors"
              title="View version history and rollback"
            >
              History ({currentScript?.history?.length || 1})
            </button>

            <div className="h-4 w-px bg-slate-700 mx-1" />

            <button type="button"
              onClick={handleExportJson}
              className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-300 transition-colors"
              title="Export script as JSON"
            >
              Export
            </button>

            <label className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-300 transition-colors cursor-pointer">
              Import
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.mevo"
                className="hidden"
                onChange={handleImportFile}
              />
            </label>

            <div className="h-4 w-px bg-slate-700 mx-1" />

            <button type="button"
              onClick={handleApplyToChart}
              className="flex items-center gap-1.5 rounded bg-blue-600 hover:bg-blue-500 px-3.5 py-1 text-white font-medium shadow-sm transition-colors"
              title="Compile and attach this custom indicator directly to the active chart"
            >
              <span>+</span>
              <span>Apply to Chart</span>
            </button>

            {headerDockActions}
            <button type="button"
              onClick={onClose}
              className="ml-1 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Close Script Studio"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Status Toast */}
        {statusMessage && (
          <div className="absolute top-14 right-8 z-50 rounded bg-teal-500/90 text-slate-950 px-3 py-1.5 text-xs font-semibold shadow-lg backdrop-blur">
            {statusMessage}
          </div>
        )}

        {/* Main Workspace Layout */}
        <div className="flex flex-1 overflow-hidden">
          {/* Left Sidebar: Script Library & Explorer */}
          <div className="flex w-64 flex-col border-r border-slate-800 bg-[#060913] text-xs">
            {/* Sidebar Search & New Button */}
            <div className="p-2 border-b border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-300 tracking-wider text-[11px] uppercase">
                  Script Explorer
                </span>
                <button type="button"
                  onClick={handleNewScript}
                  className="rounded bg-teal-500/20 text-teal-400 hover:bg-teal-500/30 px-2 py-0.5 text-[11px] font-medium"
                >
                  + New
                </button>
              </div>

              <input
                type="text"
                placeholder="Search scripts..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded bg-slate-900 border border-slate-800 px-2 py-1 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-teal-500"
              />

              {/* Folder Filter Chips */}
              <div className="flex flex-wrap gap-1">
                {(['all', 'starters', 'user', 'favorites', 'migrated'] as FolderFilter[]).map((f) => (
                  <button type="button"
                    key={f}
                    onClick={() => setFolderFilter(f)}
                    className={`rounded px-2 py-0.5 text-[11px] uppercase font-medium transition-colors ${
                      folderFilter === f
                        ? 'bg-slate-700 text-teal-400 border border-teal-500/30'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {f === 'starters' ? 'Starters [15]' : f}
                  </button>
                ))}
              </div>
            </div>

            {/* Script List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/40">
              {filteredScripts.map((s) => {
                const isActive = s.id === activeScriptId;
                return (
                  /* biome-ignore lint/a11y/useSemanticElements: script row wraps nested favorite, duplicate, and delete buttons */
                  <div
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setActiveScriptId(s.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveScriptId(s.id);
                      }
                    }}
                    className={`group flex items-center justify-between p-2.5 cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-slate-800/80 border-l-2 border-teal-400 text-white'
                        : 'hover:bg-slate-900/60 text-slate-300'
                    }`}
                  >
                    <div className="flex-1 min-w-0 pr-1">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="truncate font-medium text-[12.5px]">{s.name}</span>
                        {s.isStarter && (
                          <span className="rounded bg-blue-950/80 text-blue-300 border border-blue-800/40 text-[11px] px-1.5 font-mono">
                            PRO
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-400">
                        <span>{s.category}</span>
                        <span>•</span>
                        <span>{s.overlay ? 'Overlay' : 'Pane'}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button type="button"
                        onClick={(e) => handleToggleFavorite(s.id, e)}
                        className={`p-1 hover:text-amber-400 ${s.isFavorite ? 'text-amber-400 opacity-100' : 'text-slate-500'}`}
                        title="Favorite"
                      >
                        ★
                      </button>
                      <button type="button"
                        onClick={(e) => handleDuplicate(s.id, e)}
                        className="p-1 hover:text-teal-400 text-slate-500"
                        title="Duplicate"
                      >
                        ⎘
                      </button>
                      {!s.isStarter && (
                        <button type="button"
                          onClick={(e) => handleDelete(s.id, e)}
                          className="p-1 hover:text-rose-400 text-slate-500"
                          title="Delete script"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredScripts.length === 0 && (
                <div className="p-4 text-center text-slate-500 text-xs">
                  No scripts found matching filter.
                </div>
              )}
            </div>
          </div>

          {/* Center & Bottom: Editor and Tabbed Output Panel */}
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* CodeMirror Editor Area */}
            <div className="flex-1 overflow-hidden relative">
              <MevoCodeEditor
                value={sourceCode}
                onChange={handleCodeChange}
                diagnostics={compiled?.diagnostics || []}
                onCursorChange={(line, col) => setCursorPos({ line, col })}
                onSaveShortcut={handleSave}
              />
            </div>

            {/* Bottom Tabs Header */}
            <div className="flex h-9 items-center justify-between border-t border-slate-800 bg-[#070B16] px-3 text-xs select-none">
              <div className="flex items-center gap-1">
                <button type="button"
                  onClick={() => setActiveBottomTab('diagnostics')}
                  className={`flex items-center gap-1.5 rounded-t px-3 py-1 font-medium transition-colors ${
                    activeBottomTab === 'diagnostics'
                      ? 'bg-slate-800 text-teal-400 border-t-2 border-teal-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>Diagnostics & Repaint Audit</span>
                  {compiled?.diagnostics.length ? (
                    <span className="rounded-full bg-slate-700 px-1.5 text-[11px] font-mono tabular-nums">
                      {compiled.diagnostics.length}
                    </span>
                  ) : null}
                </button>

                <button type="button"
                  onClick={() => setActiveBottomTab('preview')}
                  className={`flex items-center gap-1.5 rounded-t px-3 py-1 font-medium transition-colors ${
                    activeBottomTab === 'preview'
                      ? 'bg-slate-800 text-teal-400 border-t-2 border-teal-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>Interactive Live Preview</span>
                </button>

                <button type="button"
                  onClick={() => setActiveBottomTab('parameters')}
                  className={`flex items-center gap-1.5 rounded-t px-3 py-1 font-medium transition-colors ${
                    activeBottomTab === 'parameters'
                      ? 'bg-slate-800 text-teal-400 border-t-2 border-teal-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>Inputs ({compiled?.inputs.length || 0})</span>
                </button>

                <button type="button"
                  onClick={() => setActiveBottomTab('docs')}
                  className={`flex items-center gap-1.5 rounded-t px-3 py-1 font-medium transition-colors ${
                    activeBottomTab === 'docs'
                      ? 'bg-slate-800 text-teal-400 border-t-2 border-teal-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>Documentation & API</span>
                </button>

                <button type="button"
                  onClick={() => setActiveBottomTab('ai')}
                  className={`flex items-center gap-1.5 rounded-t px-3 py-1 font-medium transition-colors ${
                    activeBottomTab === 'ai'
                      ? 'bg-slate-800 text-teal-400 border-t-2 border-teal-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>MEVO AI Assistant</span>
                  <span className="h-1.5 w-1.5 rounded-full bg-teal-400 animate-pulse" />
                </button>
              </div>

              {execResult && (
                <div className="flex items-center gap-3 text-[11px] font-mono text-slate-500">
                  <span>Exec: {execResult.executionMs}ms</span>
                  <span>Steps: {execResult.stepsExecuted.toLocaleString()}</span>
                  <span>Bars: {execResult.barCount}</span>
                </div>
              )}
            </div>

            {/* Bottom Tab Content Panels */}
            <div className="h-56 border-t border-slate-800/80 bg-[#050811] overflow-y-auto p-3 text-xs">
              {/* Tab 1: Diagnostics & Repaint Audit */}
              {activeBottomTab === 'diagnostics' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 h-full">
                  {/* Left: Repaint & Causality Audit Card */}
                  <div className="rounded border border-slate-800 bg-[#080D1A] p-3 space-y-2 overflow-y-auto">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-200">Repaint & Lookahead Audit</span>
                        <span
                          className={`rounded px-2 py-0.5 font-mono tabular-nums text-[11px] font-semibold ${
                            compiled?.repaintAudit.rating === 'CONFIRMED_CAUSAL'
                              ? 'bg-teal-950 text-teal-400 border border-teal-500/40'
                              : compiled?.repaintAudit.rating === 'DEVELOPING_CURRENT_BAR'
                              ? 'bg-blue-950 text-blue-400 border border-blue-500/40'
                              : compiled?.repaintAudit.rating === 'DELAYED_CONFIRMATION'
                              ? 'bg-purple-950 text-purple-400 border border-purple-500/40'
                              : 'bg-rose-950 text-rose-400 border border-rose-500/40'
                          }`}
                        >
                          {compiled?.repaintAudit.rating || 'CONFIRMED_CAUSAL'} (Score: {compiled?.repaintAudit.score ?? 100}/100)
                        </span>
                      </div>
                    </div>

                    <p className="text-slate-300 text-xs">
                      {compiled?.repaintAudit.summary || 'Strictly causal and non-repainting.'}
                    </p>

                    {compiled?.repaintAudit.reasons && compiled.repaintAudit.reasons.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <span className="text-[11px] font-semibold text-slate-400">Findings & Evidence:</span>
                        <ul className="list-disc list-inside text-slate-400 text-[11px] space-y-0.5">
                          {compiled.repaintAudit.reasons.map((r) => (
                            <li key={r}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {/* Right: Compiler Diagnostics List */}
                  <div className="rounded border border-slate-800 bg-[#080D1A] p-3 overflow-y-auto">
                    <div className="font-semibold text-slate-200 mb-2">
                      Compiler Diagnostics ({compiled?.diagnostics.length || 0})
                    </div>
                    {compiled?.diagnostics && compiled.diagnostics.length > 0 ? (
                      <div className="space-y-1.5 font-mono text-xs">
                        {compiled.diagnostics.map((d) => (
                          <div
                            key={`${d.severity}_${d.line}_${d.col}_${d.message}`}
                            className={`flex items-start gap-2 p-1.5 rounded ${
                              d.severity === 'error'
                                ? 'bg-rose-950/40 text-rose-300 border border-rose-800/40'
                                : d.severity === 'warning'
                                ? 'bg-amber-950/40 text-amber-300 border border-amber-800/40'
                                : 'bg-slate-900 text-slate-300 border border-slate-800'
                            }`}
                          >
                            <span className="font-bold">
                              {d.severity === 'error' ? '✕' : d.severity === 'warning' ? '⚠' : 'ℹ'}
                            </span>
                            <div className="flex-1">
                              <div>
                                [Ln {d.line}, Col {d.col}] {d.message}
                              </div>
                              {d.suggestion && (
                                <div className="text-[11px] text-teal-400 mt-1">
                                  Suggestion: {d.suggestion}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 text-emerald-400 font-mono py-2">
                        <span>✓</span>
                        <span>0 errors, 0 warnings. Code is clean and valid.</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Tab 2: Interactive Live Preview */}
              {activeBottomTab === 'preview' && (
                <div className="flex h-full gap-4">
                  <div className="flex-1 relative rounded border border-slate-800 overflow-hidden bg-[#090E1B]">
                    <canvas
                      ref={liveCanvasRef}
                      width={900}
                      height={190}
                      className="w-full h-full object-fill"
                    />
                  </div>
                </div>
              )}

              {/* Tab 3: Script Parameters & Inputs */}
              {activeBottomTab === 'parameters' && (
                <div className="space-y-3">
                  <div className="font-semibold text-slate-200">Script Parameters & Inputs</div>
                  {compiled?.inputs && compiled.inputs.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                      {compiled.inputs.map((inp) => (
                        <div key={inp.id} className="rounded border border-slate-800 bg-[#080D1A] p-2 space-y-1">
                          <div className="block text-[11px] font-medium text-slate-300">
                            {inp.name} <span className="text-slate-500 font-mono">({inp.id})</span>
                          </div>
                          {inp.type === 'bool' ? (
                            <label className="flex items-center gap-2 cursor-pointer mt-1">
                              <input
                                type="checkbox"
                                checked={Boolean(paramOverrides[inp.id] ?? inp.defaultValue)}
                                onChange={(e) =>
                                  setParamOverrides({ ...paramOverrides, [inp.id]: e.target.checked })
                                }
                                className="rounded border-slate-700 bg-slate-900 text-teal-500 focus:ring-0"
                              />
                              <span className="text-slate-400 text-xs">Enabled</span>
                            </label>
                          ) : (
                            <input
                              type={inp.type === 'int' || inp.type === 'float' ? 'number' : 'text'}
                              step={inp.step || (inp.type === 'float' ? 0.1 : 1)}
                              min={inp.min}
                              max={inp.max}
                              value={String(paramOverrides[inp.id] ?? inp.defaultValue)}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const val =
                                  inp.type === 'int'
                                    ? parseInt(raw) || 0
                                    : inp.type === 'float'
                                    ? parseFloat(raw) || 0
                                    : raw;
                                setParamOverrides({ ...paramOverrides, [inp.id]: val });
                              }}
                              className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs text-white focus:outline-none focus:border-teal-500"
                            />
                          )}
                          {inp.tooltip && (
                            <div className="text-[11px] text-slate-400">{inp.tooltip}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-slate-500 text-xs py-2">
                      No input.* parameters defined in this script. Use input.int(), input.float(), or input.bool() to declare user-adjustable inputs.
                    </div>
                  )}
                </div>
              )}

              {/* Tab 4: Documentation Reference */}
              {activeBottomTab === 'docs' && (
                <div className="flex h-full gap-3">
                  <div className="w-56 space-y-2 border-r border-slate-800 pr-3">
                    <input
                      type="text"
                      placeholder="Search functions..."
                      value={docSearchQuery}
                      onChange={(e) => setDocSearchQuery(e.target.value)}
                      className="w-full rounded bg-slate-900 border border-slate-800 px-2 py-1 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-teal-500"
                    />
                    <div className="space-y-0.5">
                      {['all', 'ta', 'math', 'builtins', 'plot', 'input', 'color'].map((cat) => (
                        <button type="button"
                          key={cat}
                          onClick={() => setDocCategoryFilter(cat)}
                          className={`w-full text-left px-2 py-1 rounded text-xs font-mono capitalize transition-colors ${
                            docCategoryFilter === cat
                              ? 'bg-slate-800 text-teal-400 font-bold'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {cat === 'all' ? 'All Functions' : `${cat}.*`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto space-y-2 pr-2">
                    {filteredDocs.map((doc) => (
                      <div key={doc.name} className="rounded border border-slate-800 bg-[#080D1A] p-3 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-[12.5px] text-teal-400">{doc.signature}</span>
                          <span className="rounded bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-[11px] text-slate-300 font-mono">
                            {doc.returnType}
                          </span>
                        </div>
                        <p className="text-slate-300 text-[12.5px] leading-relaxed">{doc.description}</p>
                        {doc.causalityNote && (
                          <div className="text-[11px] text-amber-400">
                            🛡 {doc.causalityNote}
                          </div>
                        )}
                        <div className="flex items-center justify-between pt-1">
                          <code className="text-[11.5px] text-slate-300 font-mono bg-slate-900 px-1.5 py-0.5 rounded">
                            {doc.example}
                          </code>
                          <button type="button"
                            onClick={() => {
                              setSourceCode(`${sourceCode}\n${doc.example}\n`);
                              setIsDirty(true);
                              flashStatus(`Appended ${doc.name} example`);
                            }}
                            className="rounded bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1 text-[11px]"
                          >
                            Insert
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Tab 5: MEVO AI Script Assistant */}
              {activeBottomTab === 'ai' && (
                <div className="flex flex-col h-full space-y-2">
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 text-[11px]">
                    <span className="text-slate-400 font-semibold whitespace-nowrap">Quick Prompts:</span>
                    <button type="button"
                      onClick={() => handleSendAiPrompt('Generate an EMA ribbon with 4 smoothed moving averages and fill bands')}
                      className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-0.5 text-slate-300 whitespace-nowrap"
                    >
                      EMA Ribbon
                    </button>
                    <button type="button"
                      onClick={() => handleSendAiPrompt('Explain how this script calculates its indicators and whether it repaints')}
                      className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-0.5 text-slate-300 whitespace-nowrap"
                    >
                      Explain Script
                    </button>
                    <button type="button"
                      onClick={() => handleSendAiPrompt('Audit this script for repainting and explain any lookahead risks')}
                      className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-0.5 text-slate-300 whitespace-nowrap"
                    >
                      Audit Repainting
                    </button>
                    <button type="button"
                      onClick={() => handleSendAiPrompt('Add a confirmed pivot high/low marker system to this indicator')}
                      className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-0.5 text-slate-300 whitespace-nowrap"
                    >
                      Add Confirmed Pivots
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto space-y-2 p-2 rounded border border-slate-800 bg-[#080D1A]">
                    {aiMessages.length === 0 ? (
                      <div className="text-slate-500 text-xs py-2 text-center">
                        Ask MEVO AI to generate custom indicators, diagnose compilation errors, or explain technical formulas.
                      </div>
                    ) : (
                      aiMessages.map((m) => (
                        <div key={`${m.role}_${m.text.slice(0, 40)}_${m.draftScript?.slice(0, 20) || ''}`} className={`p-3 rounded text-[13px] leading-relaxed ${m.role === 'user' ? 'bg-slate-800 text-white ml-8' : 'bg-slate-900 text-slate-200 mr-8 border border-slate-700/60'}`}>
                          <div className="font-semibold text-[11px] tracking-wider text-teal-400 mb-1">
                            {m.role === 'user' ? 'YOU' : 'MEVO AI SCRIPT ASSISTANT'}
                          </div>
                          <div className="whitespace-pre-wrap">{m.text}</div>
                          {m.draftScript && (
                            <button type="button"
                              onClick={() => handleLoadAiDraft(m.draftScript!)}
                              className="mt-2 flex items-center gap-1.5 rounded bg-teal-500 text-slate-950 px-2.5 py-1 text-xs font-semibold hover:bg-teal-400"
                            >
                              <span>📥</span>
                              <span>Load Draft into Editor</span>
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Ask AI to write or fix MEVO Script..."
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSendAiPrompt()}
                      className="flex-1 rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-teal-500"
                    />
                    <button type="button"
                      onClick={() => handleSendAiPrompt()}
                      disabled={aiLoading || !aiPrompt.trim()}
                      className="rounded bg-teal-500 hover:bg-teal-400 disabled:opacity-40 text-slate-950 font-semibold px-4 py-1.5 text-xs"
                    >
                      {aiLoading ? 'Generating...' : 'Ask AI'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Version History Modal */}
        {showHistoryModal && currentScript && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-lg rounded-lg border border-slate-700 bg-[#090E1B] p-4 text-xs shadow-2xl space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="font-semibold text-white">Version History — {currentScript.name}</span>
                <button type="button"
                  onClick={() => setShowHistoryModal(false)}
                  className="text-slate-400 hover:text-white"
                >
                  ✕
                </button>
              </div>

              <div className="max-h-64 overflow-y-auto space-y-2">
                {currentScript.history && currentScript.history.length > 0 ? (
                  currentScript.history.map((h) => (
                    <div
                      key={h.version}
                      className="flex items-center justify-between p-2 rounded border border-slate-800 bg-[#060913]"
                    >
                      <div>
                        <div className="font-mono text-slate-200">Version {h.version}</div>
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                          {new Date(h.updatedAt).toLocaleString()} {h.note ? `• ${h.note}` : ''}
                        </div>
                      </div>
                      <button type="button"
                        onClick={() => {
                          const restored = scriptLibrary.restoreScriptVersion(currentScript.id, h.version);
                          if (restored) {
                            setSourceCode(restored.source);
                            setIsDirty(false);
                            setShowHistoryModal(false);
                            flashStatus(`Restored version ${h.version}`);
                          }
                        }}
                        className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-teal-400 font-medium"
                      >
                        Restore
                      </button>
                    </div>
                  ))
                ) : (
                  <div className="text-slate-500 text-center py-4">No previous version snapshots.</div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

function generateSampleBars(): Bar[] {
  const bars: Bar[] = [];
  let price = 50000;
  const now = Date.now();
  for (let i = 0; i < 80; i++) {
    const t = now - (80 - i) * 3600000;
    const change = (Math.sin(i / 5) + (Math.random() - 0.49)) * 250;
    const o = price;
    price = Math.max(1000, price + change);
    const c = price;
    const h = Math.max(o, c) + Math.random() * 80;
    const l = Math.min(o, c) - Math.random() * 80;
    const v = 50 + Math.random() * 100;
    bars.push({
      t,
      o,
      h,
      l,
      c,
      v,
      buyVol: v * 0.55,
      sellVol: v * 0.45,
      delta: v * 0.1,
    });
  }
  return bars;
}
