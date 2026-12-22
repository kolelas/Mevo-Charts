// src/engine/intelligence/chartBuilder.ts
// MEVO CHARTS — Batch 10: AI Chart Builder integrated with real MEVO Script compiler & repaint auditor

import { compileMevoScript } from '../mevoscript';
import type { IndicatorConfig } from '../../types/mevo';
import type { ChartBuilderDraft, ChartBuilderSpec } from './types';

function extractNumber(prompt: string, fallback: number, regex: RegExp): number {
  const m = prompt.match(regex);
  if (!m) return fallback;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 2 && n <= 500 ? Math.round(n) : fallback;
}

/**
 * Generates a structured analytical specification and compatible `//@version=1` MEVO Script
 * from a natural-language prompt, validates it with the REAL `compileMevoScript` compiler,
 * and returns a preview draft requiring explicit human approval before activation.
 */
export function buildChartToolDraftFromPrompt(
  prompt: string,
  prevRevision = 0
): ChartBuilderDraft {
  const q = prompt.trim();
  const lower = q.toLowerCase();
  const rev = prevRevision + 1;
  const id = `cb_${Date.now().toString(36)}`;

  let spec: ChartBuilderSpec;
  let scriptSource: string;

  if (lower.includes('ema') || lower.includes('crossover') || lower.includes('moving average')) {
    const nums = Array.from(q.matchAll(/\b(\d{1,3})\b/g))
      .map((m) => Number(m[1]))
      .filter((n) => n >= 2 && n <= 500);
    const fast = nums[0] ?? 20;
    const slow = nums[1] && nums[1] > fast ? nums[1] : fast < 50 ? 50 : fast * 2;

    spec = {
      id,
      prompt: q,
      title: `EMA ${fast}/${slow} Crossover`,
      kind: lower.includes('strategy') ? 'strategy_draft' : 'indicator',
      overlay: true,
      requiredInputs: [
        { name: 'fastLen', type: 'int', defaultValue: fast, rationale: 'Short-term exponential moving average period' },
        { name: 'slowLen', type: 'int', defaultValue: slow, rationale: 'Slow trend-filter exponential moving average period' },
      ],
      calculations: [`ta.ema(close, ${fast})`, `ta.ema(close, ${slow})`, 'Spread = fast - slow'],
      entryExitConditions: lower.includes('strategy')
        ? {
            entry: `Bullish cross: EMA(${fast}) crosses above EMA(${slow}) on closed bar`,
            exit: `Bearish cross: EMA(${fast}) crosses below EMA(${slow}) on closed bar`,
            riskNote: 'No live execution — validate via Quant Lab walk-forward with friction & slippage.',
          }
        : undefined,
      supportedNativeIndicator: { id: 'ema', period: fast, color: '#FBBF24', width: 1.4, visible: true },
    };

    scriptSource = `//@version=1
indicator("EMA ${fast}/${slow} Crossover", overlay = true, shorttitle = "EMA ${fast}/${slow}")

fastLen = input.int(${fast}, "Fast EMA Length", min = 2, max = 500)
slowLen = input.int(${slow}, "Slow EMA Length", min = 2, max = 500)

emaFast = ta.ema(close, fastLen)
emaSlow = ta.ema(close, slowLen)

plot(emaFast, "EMA Fast", color = color.teal, linewidth = 2)
plot(emaSlow, "EMA Slow", color = color.orange, linewidth = 2)
`;
  } else if (lower.includes('vwap')) {
    const mult = extractNumber(q, 2, /(\d+(?:\.\d+)?)\s*(?:sd|stdev|sigma|band)/i);
    spec = {
      id,
      prompt: q,
      title: 'Session VWAP with Deviation Bands',
      kind: 'indicator',
      overlay: true,
      requiredInputs: [
        { name: 'bandMult', type: 'float', defaultValue: mult, rationale: 'Standard deviation envelope multiplier' },
        { name: 'len', type: 'int', defaultValue: 20, rationale: 'Rolling deviation window' },
      ],
      calculations: ['ta.vwap(hlc3)', `ta.stdev(close, 20) * ${mult}`],
      supportedNativeIndicator: { id: 'vwap', period: 20, color: '#A78BFA', width: 1.4, visible: true, params: { mult } },
    };

    scriptSource = `//@version=1
indicator("VWAP Deviation Bands", overlay = true, shorttitle = "VWAP Bands")

len = input.int(20, "Deviation Window", min = 5, max = 200)
mult = input.float(${mult}, "Band Multiplier", min = 0.5, max = 5.0)

basis = ta.vwap(hlc3)
dev = ta.stdev(close, len) * mult

plot(basis, "VWAP", color = color.purple, linewidth = 2)
plot(basis + dev, "Upper Band", color = color.teal, linewidth = 1)
plot(basis - dev, "Lower Band", color = color.red, linewidth = 1)
`;
  } else if (lower.includes('rsi') || lower.includes('divergence')) {
    const len = extractNumber(q, 14, /\b(\d{1,3})\b/);
    spec = {
      id,
      prompt: q,
      title: `RSI (${len}) Momentum & Pivot Check`,
      kind: 'indicator',
      overlay: false,
      requiredInputs: [
        { name: 'len', type: 'int', defaultValue: len, rationale: 'RSI lookback length' },
        { name: 'smooth', type: 'int', defaultValue: 9, rationale: 'Signal line EMA smoothing' },
      ],
      calculations: [`ta.rsi(close, ${len})`, 'ta.ema(rsiVal, 9)', 'Reference hlines 70 / 50 / 30'],
      supportedNativeIndicator: { id: 'rsi', period: len, color: '#34D399', width: 1.4, visible: true },
    };

    scriptSource = `//@version=1
indicator("RSI (${len}) Momentum Study", overlay = false, shorttitle = "RSI ${len}")

len = input.int(${len}, "RSI Length", min = 2, max = 100)
sigLen = input.int(9, "Signal Smoothing", min = 2, max = 50)

rsiVal = ta.rsi(close, len)
rsiSig = ta.ema(rsiVal, sigLen)

hline(70, "Overbought", color = color.red, linestyle = "dashed")
hline(50, "Midline", color = color.gray, linestyle = "dotted")
hline(30, "Oversold", color = color.teal, linestyle = "dashed")

plot(rsiVal, "RSI", color = color.teal, linewidth = 2)
plot(rsiSig, "Signal", color = color.orange, linewidth = 1)
`;
  } else if (lower.includes('volatility') || lower.includes('breakout') || lower.includes('atr') || lower.includes('bollinger')) {
    const len = extractNumber(q, 20, /\b(\d{1,3})\b/);
    spec = {
      id,
      prompt: q,
      title: `Volatility Breakout Channel (${len})`,
      kind: lower.includes('strategy') ? 'strategy_draft' : 'indicator',
      overlay: true,
      requiredInputs: [
        { name: 'len', type: 'int', defaultValue: len, rationale: 'Channel basis & ATR lookback' },
        { name: 'mult', type: 'float', defaultValue: 2, rationale: 'ATR envelope width' },
      ],
      calculations: [`ta.ema(close, ${len})`, `ta.atr(14) * 2`],
      entryExitConditions: lower.includes('strategy')
        ? {
            entry: 'Closed bar breaks above upper ATR band with volume confirmation',
            exit: 'Close reverts inside EMA basis or hits protective ATR stop',
            riskNote: 'Research draft only — test out-of-sample before trusting.',
          }
        : undefined,
      supportedNativeIndicator: { id: 'bb', period: len, color: '#60A5FA', width: 1.3, visible: true, params: { mult: 2 } },
    };

    scriptSource = `//@version=1
indicator("Volatility Breakout (${len})", overlay = true, shorttitle = "Vol Break")

len = input.int(${len}, "Basis Length", min = 5, max = 200)
atrLen = input.int(14, "ATR Length", min = 2, max = 100)
mult = input.float(2.0, "ATR Multiplier", min = 0.5, max = 6.0)

basis = ta.ema(close, len)
band = ta.atr(atrLen) * mult

plot(basis, "Basis EMA", color = color.blue, linewidth = 1)
plot(basis + band, "Upper Breakout", color = color.teal, linewidth = 2)
plot(basis - band, "Lower Breakout", color = color.red, linewidth = 2)
`;
  } else {
    // General causal structure / trend envelope draft
    const len = extractNumber(q, 20, /\b(\d{1,3})\b/);
    spec = {
      id,
      prompt: q,
      title: `Structure Range & Trend (${len})`,
      kind: 'indicator',
      overlay: true,
      requiredInputs: [
        { name: 'len', type: 'int', defaultValue: len, rationale: 'Rolling swing channel window' },
      ],
      calculations: [`ta.highest(high, ${len})`, `ta.lowest(low, ${len})`, `ta.ema(close, ${len})`],
      supportedNativeIndicator: { id: 'donchian', period: len, color: '#FBBF24', width: 1.3, visible: true },
    };

    scriptSource = `//@version=1
indicator("Structure Channel (${len})", overlay = true, shorttitle = "Struct ${len}")

len = input.int(${len}, "Lookback", min = 5, max = 200)

hi = ta.highest(high, len)
lo = ta.lowest(low, len)
mid = ta.ema(close, len)

plot(hi, "Range High", color = color.teal, linewidth = 1)
plot(mid, "Trend Mid", color = color.orange, linewidth = 2)
plot(lo, "Range Low", color = color.red, linewidth = 1)
`;
  }

  return validateChartBuilderDraft(spec, scriptSource, rev, `Generated from prompt: "${q}"`);
}

/**
 * Re-compiles & audits any user-edited script revision using the REAL MEVO Script compiler.
 */
export function validateChartBuilderDraft(
  spec: ChartBuilderSpec,
  scriptSource: string,
  revision: number,
  revisionNotes: string
): ChartBuilderDraft {
  const compiled = compileMevoScript(scriptSource);
  const safetyChecks: ChartBuilderDraft['safetyChecks'] = [];

  const errorCount = compiled.diagnostics.filter((d) => d.severity === 'error').length;
  safetyChecks.push({
    check: 'Compiler Syntax & References',
    status: errorCount === 0 && compiled.isValid ? 'pass' : 'fail',
    detail: errorCount === 0 ? 'Compiled cleanly with MEVO Script v1.0 compiler.' : `${errorCount} compile error(s) found.`,
  });

  // Division-by-zero static risk scan
  const hasDiv = /\//.test(scriptSource.replace(/\/\/.*$/gm, ''));
  safetyChecks.push({
    check: 'Division-by-Zero Guard',
    status: hasDiv ? 'warning' : 'pass',
    detail: hasDiv
      ? 'Script contains division operator — verify denominator cannot be zero in flat/low-volume regimes.'
      : 'No raw division operator detected.',
  });

  // Future look-ahead / negative index static check
  const negIndex = /\[\s*-\s*\d+\s*\]/.test(scriptSource);
  safetyChecks.push({
    check: 'Future-Data / Negative Indexing',
    status: negIndex ? 'fail' : 'pass',
    detail: negIndex
      ? 'CONFIRMED look-ahead risk: negative series offset detected.'
      : 'No negative series offsets detected.',
  });

  // Unbounded loop check
  const hasFor = /\bfor\b/.test(scriptSource);
  safetyChecks.push({
    check: 'Computational Complexity',
    status: hasFor ? 'warning' : 'pass',
    detail: hasFor
      ? 'Loop detected — runtime caps loops at MAX_LOOP_ITERS (200).'
      : 'Vectorized/linear O(N) indicator pass.',
  });

  // Repaint rating mapping
  safetyChecks.push({
    check: 'Repaint & Causality Audit',
    status:
      compiled.repaintAudit.rating === 'CONFIRMED_CAUSAL'
        ? 'pass'
        : compiled.repaintAudit.rating === 'REPAINT_RISK'
          ? 'fail'
          : 'warning',
    detail: `${compiled.repaintAudit.rating}: ${compiled.repaintAudit.summary}`,
  });

  return {
    id: spec.id,
    revision,
    createdAtIso: new Date().toISOString(),
    spec,
    scriptSource,
    isValid: compiled.isValid,
    diagnostics: compiled.diagnostics,
    repaintAudit: compiled.repaintAudit,
    safetyChecks,
    approved: false,
    revisionNotes,
  };
}

export function buildApprovedIndicatorConfig(draft: ChartBuilderDraft): IndicatorConfig | null {
  const base = draft.spec.supportedNativeIndicator;
  if (!base || !base.id) return null;
  return {
    uid: `ai_${Date.now().toString(36)}`,
    id: base.id,
    period: base.period ?? 20,
    color: base.color || '#FBBF24',
    width: base.width ?? 1.4,
    visible: true,
    params: base.params ? { ...base.params } : undefined,
  };
}
