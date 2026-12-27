import React, { useMemo, useState } from 'react';
import {
  isDestructiveAction,
  type MevoChatAction,
  normalizeStrategyDraft,
  runInlineStrategyBacktest,
  summarizeActionLabel,
  validateMevoChatAction,
} from '../../engine/ai/chatActions';
import { compileMevoScript } from '../../engine/mevoscript';
import { scriptLibrary } from '../../engine/scriptStorage';
import {
  loadStrategies,
  saveStrategies,
  upsertStrategy,
} from '../../engine/quant/lab/storage';
import type { PerformanceReport, StrategyDefinition } from '../../engine/quant/lab/types';
import type {
  AdapterMeta,
  AiActionResultRecord,
  Bar,
  ChartConfig,
  IndicatorConfig,
  MarketType,
} from '../../types/mevo';

export interface MevoScriptInlineCardProps {
  code: string;
  onApplyScriptToChart?: (cfg: IndicatorConfig) => void;
  onOpenScriptStudio?: (code: string) => void;
  onFixWithAi?: (prompt: string) => void;
  onToast?: (msg: string) => void;
}

export const MevoScriptInlineCard: React.FC<MevoScriptInlineCardProps> = ({
  code,
  onApplyScriptToChart,
  onOpenScriptStudio,
  onFixWithAi,
  onToast,
}) => {
  const [savedId, setSavedId] = useState<string | null>(null);
  const [attached, setAttached] = useState(false);
  const [showCode, setShowCode] = useState(false);

  const trimmed = code.trim();
  const compiled = useMemo(() => compileMevoScript(trimmed), [trimmed]);
  const errorDiags = compiled.diagnostics.filter((d) => d.severity === 'error');
  const warnDiags = compiled.diagnostics.filter((d) => d.severity === 'warning');

  const ensureSaved = (): string => {
    if (savedId) return savedId;
    const record = scriptLibrary.createScript(
      compiled.name || 'AI Indicator',
      `Created in MEVO AI Chat (${compiled.overlay ? 'overlay' : 'sub-pane'})`,
      compiled.overlay,
      trimmed
    );
    setSavedId(record.id);
    return record.id;
  };

  const handleSave = () => {
    const id = ensureSaved();
    onToast?.(`Saved "${compiled.name || 'AI Indicator'}" (${id.slice(0, 12)}…)`);
  };

  const handleAttach = () => {
    if (!compiled.isValid || !onApplyScriptToChart) return;
    const sid = ensureSaved();
    const defaultParams: Record<string, number | string | boolean> = {};
    for (const inp of compiled.inputs) {
      defaultParams[inp.id] = inp.defaultValue;
    }
    const cfg: IndicatorConfig = {
      uid: `ms_${sid}_${Date.now().toString(36).slice(2, 6)}`,
      id: `mevo_${sid}`,
      period: Number(defaultParams.len ?? defaultParams.length ?? 14),
      color: compiled.plots[0]?.color || '#2EC4B6',
      width: compiled.plots[0]?.lineWidth || 1.6,
      visible: true,
      kind: 'mevo-script',
      scriptId: sid,
      scriptName: compiled.name || 'AI Indicator',
      scriptSource: trimmed,
      scriptLangVersion: compiled.version || '1.0',
      scriptOverlay: compiled.overlay,
      params: defaultParams,
    };
    onApplyScriptToChart(cfg);
    setAttached(true);
  };

  return (
    <div className="mai-studio-card">
      <div className="mai-studio-hdr">
        <div className="mai-studio-title">
          <span className="mai-studio-glyph">λ</span>
          <span>{compiled.name || 'MEVO Script'}</span>
          <span className="mai-studio-sub">
            {compiled.overlay ? 'Overlay' : 'Pane'} · {compiled.plots.length} plot
            {compiled.plots.length === 1 ? '' : 's'}
          </span>
        </div>
        <span className={`mai-status ${compiled.isValid ? 'ok' : 'bad'}`}>
          {compiled.isValid ? 'Compiled' : `${errorDiags.length} Error${errorDiags.length === 1 ? '' : 's'}`}
        </span>
      </div>

      {errorDiags.length > 0 && (
        <div className="mai-diag-list">
          {(() => {
            const seen = new Map<string, number>();
            return errorDiags.slice(0, 4).map((d) => {
              const base = `err_${d.line}_${d.col}_${d.message.slice(0, 32)}`;
              const n = (seen.get(base) ?? 0) + 1;
              seen.set(base, n);
              return (
                <div key={`${base}_${n}`} className="mai-diag-row err">
                  L{d.line}:{d.col} · {d.message}
                </div>
              );
            });
          })()}
        </div>
      )}

      {errorDiags.length === 0 && warnDiags.length > 0 && (
        <div className="mai-diag-list">
          {(() => {
            const seen = new Map<string, number>();
            return warnDiags.slice(0, 2).map((d) => {
              const base = `warn_${d.line}_${d.col}_${d.message.slice(0, 32)}`;
              const n = (seen.get(base) ?? 0) + 1;
              seen.set(base, n);
              return (
                <div key={`${base}_${n}`} className="mai-diag-row warn">
                  L{d.line}: {d.message}
                </div>
              );
            });
          })()}
        </div>
      )}

      {showCode && (
        <pre className="mai-studio-code">
          <code>{trimmed}</code>
        </pre>
      )}

      <div className="mai-action-btns wrap">
        {compiled.isValid && onApplyScriptToChart && (
          <button type="button" className="approve" onClick={handleAttach}>
            {attached ? '✓ Attached' : '+ Attach to Chart'}
          </button>
        )}
        <button type="button" onClick={handleSave}>
          {savedId ? '✓ Saved' : 'Save Script'}
        </button>
        {!compiled.isValid && onFixWithAi && (
          <button
            type="button"
            className="approve"
            onClick={() => {
              const summary = errorDiags.map((e) => `L${e.line}:${e.col} ${e.message}`).join('; ');
              onFixWithAi(
                `Fix the compile errors in this MEVO Script v1.0 and return only the corrected \`\`\`mevoscript block. Errors: ${summary}\n\n\`\`\`mevoscript\n${trimmed}\n\`\`\``
              );
            }}
          >
            Fix Errors
          </button>
        )}
        <button type="button" onClick={() => setShowCode((v) => !v)}>
          {showCode ? 'Hide Code' : 'Code'}
        </button>
        <button
          type="button"
          onClick={() => {
            try {
              navigator.clipboard?.writeText(trimmed);
              onToast?.('MEVO Script copied');
            } catch {
              // ignore
            }
          }}
        >
          Copy
        </button>
        {onOpenScriptStudio && (
          <button
            type="button"
            className="subtle-link"
            onClick={() => onOpenScriptStudio(trimmed)}
            title="Open in Script Studio"
          >
            Studio ↗
          </button>
        )}
      </div>
    </div>
  );
};

export interface MevoStrategyInlineCardProps {
  rawJson: string;
  bars: Bar[];
  chart: ChartConfig;
  marketType: MarketType;
  meta?: AdapterMeta;
  onOpenQuantLab?: () => void;
  onToast?: (msg: string) => void;
}

export const MevoStrategyInlineCard: React.FC<MevoStrategyInlineCardProps> = ({
  rawJson,
  bars,
  chart,
  marketType,
  meta,
  onOpenQuantLab,
  onToast,
}) => {
  const [report, setReport] = useState<PerformanceReport | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [showJson, setShowJson] = useState(false);

  const parsedResult = useMemo<{
    strategy: StrategyDefinition | null;
    errors: string[];
    warnings: string[];
  }>(() => {
    try {
      const obj: unknown = JSON.parse(rawJson.trim());
      const res = normalizeStrategyDraft(obj);
      if (res.ok) return { strategy: res.strategy, errors: [], warnings: res.warnings };
      return { strategy: null, errors: res.errors, warnings: [] };
    } catch (err) {
      return {
        strategy: null,
        errors: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid strategy JSON'],
        warnings: [],
      };
    }
  }, [rawJson]);

  const strat = parsedResult.strategy;

  const handleRunBacktest = () => {
    if (!strat) return;
    if (!bars.length) {
      setRunError('No OHLCV bars loaded on the active chart yet.');
      return;
    }
    setRunning(true);
    setRunError(null);
    try {
      const res = runInlineStrategyBacktest(bars, strat, {
        symbol: chart.symbol,
        marketType,
        timeframe: chart.tf,
        meta,
        startingCapital: 10_000,
      });
      setReport(res);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Backtest failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleSaveStrategy = () => {
    if (!strat) return;
    const existing = loadStrategies();
    const next = upsertStrategy(existing, strat);
    const savedRes = saveStrategies(next);
    if (savedRes.ok) {
      setSaved(true);
      onToast?.(`Saved "${strat.name}" to Quant Lab`);
    } else {
      onToast?.(savedRes.error || 'Could not save strategy');
    }
  };

  return (
    <div className="mai-studio-card">
      <div className="mai-studio-hdr">
        <div className="mai-studio-title">
          <span className="mai-studio-glyph">∑</span>
          <span>{strat?.name || 'Strategy Draft'}</span>
          {strat && (
            <span className="mai-studio-sub">
              {strat.directionMode.toUpperCase()} · {strat.exits.stopLossType === 'none' ? 'No SL' : `SL ${strat.exits.stopLossValue}`}
              {strat.exits.takeProfitType !== 'none' ? ` · TP ${strat.exits.takeProfitValue}` : ''}
            </span>
          )}
        </div>
        <span className={`mai-status ${strat ? 'ok' : 'bad'}`}>
          {report ? `${report.totalTrades} Trades` : strat ? 'Ready' : 'Invalid'}
        </span>
      </div>

      {parsedResult.errors.length > 0 && (
        <div className="mai-diag-list">
          {(() => {
            const seen = new Map<string, number>();
            return parsedResult.errors.map((e) => {
              const base = `sterr_${e.slice(0, 40)}`;
              const n = (seen.get(base) ?? 0) + 1;
              seen.set(base, n);
              return (
                <div key={`${base}_${n}`} className="mai-diag-row err">
                  {e}
                </div>
              );
            });
          })()}
        </div>
      )}

      {runError && (
        <div className="mai-diag-list">
          <div className="mai-diag-row err">{runError}</div>
        </div>
      )}

      {report && (
        <div className="mai-kpi-wrap">
          <div className="mai-kpi-grid">
            <div className="mai-kpi-cell">
              <span>Net Return</span>
              <strong className={report.netReturnPct >= 0 ? 'pos' : 'neg'}>
                {report.netReturnPct >= 0 ? '+' : ''}
                {report.netReturnPct.toFixed(2)}%
              </strong>
            </div>
            <div className="mai-kpi-cell">
              <span>Win Rate</span>
              <strong>{report.winRatePct.toFixed(1)}%</strong>
            </div>
            <div className="mai-kpi-cell">
              <span>Profit Factor</span>
              <strong>{report.profitFactor != null ? report.profitFactor.toFixed(2) : 'N/A'}</strong>
            </div>
            <div className="mai-kpi-cell">
              <span>Max DD</span>
              <strong className="neg">-{report.maxDrawdownPct.toFixed(2)}%</strong>
            </div>
            <div className="mai-kpi-cell">
              <span>Sharpe</span>
              <strong>{report.sharpeRatio != null ? report.sharpeRatio.toFixed(2) : 'N/A'}</strong>
            </div>
            <div className="mai-kpi-cell">
              <span>Expectancy</span>
              <strong>{report.expectancyR.toFixed(2)}R</strong>
            </div>
          </div>
          {report.insufficientSampleFlags.length > 0 && (
            <div className="mai-diag-row warn">
              {report.insufficientSampleFlags[0]}
            </div>
          )}
          <div className="mai-studio-footnote">
            Simulated on {report.datasetInfo.closedBarCount} closed {chart.symbol} ({chart.tf}) bars · $10k · conservative SL-first · costs applied.
          </div>
        </div>
      )}

      {showJson && (
        <pre className="mai-studio-code">
          <code>{rawJson.trim()}</code>
        </pre>
      )}

      <div className="mai-action-btns wrap">
        {strat && (
          <button type="button" className="approve" disabled={running} onClick={handleRunBacktest}>
            {running ? 'Running…' : report ? '↻ Re-run Backtest' : '▶ Run Backtest'}
          </button>
        )}
        {strat && (
          <button type="button" onClick={handleSaveStrategy}>
            {saved ? '✓ Saved' : 'Save Strategy'}
          </button>
        )}
        <button type="button" onClick={() => setShowJson((v) => !v)}>
          {showJson ? 'Hide JSON' : 'JSON'}
        </button>
        {onOpenQuantLab && (
          <button
            type="button"
            className="subtle-link"
            onClick={onOpenQuantLab}
            title="Open Quant Lab"
          >
            Quant Lab ↗
          </button>
        )}
      </div>
    </div>
  );
};

export interface MevoActionInlineCardProps {
  rawJson: string;
  appliedKeys: Record<string, boolean>;
  actionResults?: Record<string, AiActionResultRecord>;
  onExecuteAction: (action: MevoChatAction, actionKey: string, approved?: boolean) => void;
  onExecuteAll: (actions: Array<{ action: MevoChatAction; key: string }>, approved?: boolean) => void;
  cardId: string;
}

export const MevoActionInlineCard: React.FC<MevoActionInlineCardProps> = ({
  rawJson,
  appliedKeys,
  actionResults,
  onExecuteAction,
  onExecuteAll,
  cardId,
}) => {
  const [showJson, setShowJson] = useState(false);

  const parsed = useMemo(() => {
    try {
      const data: unknown = JSON.parse(rawJson.trim());
      const list = Array.isArray(data)
        ? data
        : data && typeof data === 'object' && Array.isArray((data as { actions?: unknown[] }).actions)
          ? (data as { actions: unknown[] }).actions
          : [data];
      const actions: MevoChatAction[] = [];
      const errors: string[] = [];
      for (const item of list) {
        const res = validateMevoChatAction(item);
        if (res.ok) actions.push(res.action);
        else errors.push(res.error);
      }
      return { actions, errors };
    } catch (err) {
      return {
        actions: [] as MevoChatAction[],
        errors: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid action JSON'],
      };
    }
  }, [rawJson]);

  const keyed = parsed.actions.map((action, idx) => ({
    action,
    key: `${cardId}_${action.type}_${idx}`,
    destructive: isDestructiveAction(action),
    result: actionResults?.[`${cardId}_${action.type}_${idx}`],
  }));
  const isDone = (k: (typeof keyed)[number]) =>
    Boolean(appliedKeys[k.key] || k.result?.status === 'applied');
  const pendingSafe = keyed.filter((k) => !isDone(k) && !k.destructive);
  const pendingCount = keyed.filter((k) => !isDone(k)).length;
  const failedCount = keyed.filter((k) => k.result?.status === 'failed').length;
  const awaitingCount = keyed.filter(
    (k) => !isDone(k) && (k.result?.status === 'awaiting_approval' || k.destructive)
  ).length;
  const allApplied = keyed.length > 0 && pendingCount === 0 && failedCount === 0;

  return (
    <div className="mai-studio-card">
      <div className="mai-studio-hdr">
        <div className="mai-studio-title">
          <span className="mai-studio-glyph">⚡</span>
          <span>Chart Actions</span>
          <span className="mai-studio-sub">
            {keyed.length} action{keyed.length === 1 ? '' : 's'}
          </span>
        </div>
        <span
          className={`mai-status ${
            allApplied ? 'ok' : failedCount > 0 || (parsed.errors.length && !keyed.length) ? 'bad' : ''
          }`}
        >
          {allApplied
            ? 'Applied'
            : failedCount > 0
              ? `${failedCount} Failed`
              : awaitingCount > 0
                ? 'Confirm'
                : pendingCount > 0
                  ? `${pendingCount} Ready`
                  : 'Error'}
        </span>
      </div>

      {keyed.length > 0 && (
        <div className="mai-action-list">
          {keyed.map((item) => {
            const { action, key, destructive, result } = item;
            const done = isDone(item);
            const btnLabel = done
              ? '✓ Applied'
              : result?.status === 'failed'
                ? 'Retry'
                : result?.status === 'awaiting_clarification'
                  ? 'Retry'
                  : destructive
                    ? 'Confirm'
                    : action.type === 'open_module'
                      ? 'Open ↗'
                      : 'Apply';
            return (
              <div key={key} className="mai-action-row" style={{ flexWrap: 'wrap', gap: 4 }}>
                <span className="mai-action-row-lbl">{summarizeActionLabel(action)}</span>
                <button
                  type="button"
                  className={done ? 'done' : destructive ? 'reject' : ''}
                  onClick={() => onExecuteAction(action, key, true)}
                >
                  {btnLabel}
                </button>
                {result?.message && result.status !== 'applied' && (
                  <div
                    className={`mai-diag-row ${result.status === 'failed' ? 'err' : 'warn'}`}
                    style={{ width: '100%' }}
                  >
                    {result.message}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {parsed.errors.length > 0 && (
        <div className="mai-diag-list">
          {(() => {
            const seen = new Map<string, number>();
            return parsed.errors.map((e) => {
              const base = `${cardId}_err_${e.slice(0, 40)}`;
              const n = (seen.get(base) ?? 0) + 1;
              seen.set(base, n);
              return (
                <div key={`${base}_${n}`} className="mai-diag-row err">
                  {e}
                </div>
              );
            });
          })()}
        </div>
      )}

      {showJson && (
        <pre className="mai-studio-code">
          <code>{rawJson.trim()}</code>
        </pre>
      )}

      <div className="mai-action-btns wrap">
        {pendingSafe.length > 1 && (
          <button
            type="button"
            className="approve"
            onClick={() =>
              onExecuteAll(
                pendingSafe.map(({ action, key }) => ({ action, key })),
                false
              )
            }
          >
            Apply All ({pendingSafe.length})
          </button>
        )}
        <button type="button" onClick={() => setShowJson((v) => !v)}>
          {showJson ? 'Hide JSON' : 'JSON'}
        </button>
      </div>
    </div>
  );
};
