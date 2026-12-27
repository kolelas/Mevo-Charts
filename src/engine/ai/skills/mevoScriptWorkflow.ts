/**
 * MEVO CHARTS AI — End-to-End MEVO Script v1.0 Creation, Compile-Check, Repair & Attachment Workflow
 *
 * Used by the Indicator & MEVO Script Creation Skill across AI Chat and Script Studio.
 * Relies directly on the real `compileMevoScript` engine — never guesses compilation validity.
 */

import type { IndicatorConfig } from '../../../types/mevo.ts';
import { compileMevoScript } from '../../mevoscript/runtime.ts';
import type { CompiledScript, MevoDiagnostic, MevoRepaintAudit } from '../../mevoscript/types.ts';

export interface MevoScriptInspectionResult {
  source: string;
  compiled: CompiledScript;
  errorDiagnostics: MevoDiagnostic[];
  warningDiagnostics: MevoDiagnostic[];
  repaintAudit: MevoRepaintAudit;
  hasLookaheadRisk: boolean;
  readyToAttach: boolean;
  repairPrompt: string | null;
}

/**
 * Checks whether a user script-creation prompt is too vague to compile sensibly
 * and returns a clear clarifying question + candidate options if needed.
 */
export function checkMevoScriptClarificationNeed(prompt: string): {
  needsClarification: boolean;
  question?: string;
  candidates?: Array<{ id: string; name: string; description: string }>;
} {
  const q = prompt.trim().toLowerCase();
  const asksForScript =
    /\b(write|create|build|make|code|generate)\b.*\b(indicator|mevo\s*script|mevoscript|script)\b/i.test(q);
  if (!asksForScript) {
    return { needsClarification: false };
  }

  const hasConcreteLogic =
    /\b(rsi|ema|sma|wma|hma|kama|macd|atr|bollinger|bb|vwap|supertrend|stoch|cci|adx|donchian|keltner|momentum|roc|divergence|crossover|crossunder|breakout|mean\s+reversion|volatility|z-?score|trend|regime|squeeze|pivot|volume|delta|oscillator|band|channel|line|signal)\b/i.test(
      q
    ) || /```/.test(prompt);

  if (hasConcreteLogic || q.length > 75) {
    return { needsClarification: false };
  }

  return {
    needsClarification: true,
    question:
      'What kind of custom MEVO Script indicator would you like me to build and attach?',
    candidates: [
      {
        id: 'trend_overlay',
        name: 'Trend Overlay (EMA ribbon / SuperTrend signals)',
        description: 'Price overlay with causal trend bias and crossover markers',
      },
      {
        id: 'momentum_oscillator',
        name: 'Momentum Oscillator (RSI / Z-Score sub-pane)',
        description: 'Separate sub-pane oscillator with threshold hlines',
      },
      {
        id: 'volatility_squeeze',
        name: 'Volatility Squeeze Detector (BB vs Keltner)',
        description: 'Compression/expansion indicator anchored to ATR and stddev',
      },
    ],
  };
}

/**
 * Inspects generated MEVO Script v1.0 code with the real compiler and detects
 * syntax errors, unsupported calls, or lookahead/repainting hazards.
 */
export function inspectMevoScriptSource(source: string): MevoScriptInspectionResult {
  const trimmed = source.trim();
  const compiled = compileMevoScript(trimmed);
  const errorDiagnostics = compiled.diagnostics.filter((d) => d.severity === 'error');
  const warningDiagnostics = compiled.diagnostics.filter((d) => d.severity === 'warning');
  const hasLookaheadRisk =
    compiled.repaintAudit.rating === 'REPAINT_RISK' ||
    /\[-\d+\]/.test(trimmed);

  const readyToAttach = compiled.isValid && !hasLookaheadRisk;

  const repairPrompt = !readyToAttach
    ? `Fix the compiler/causality issues in this MEVO Script v1.0 and return only the corrected \`\`\`mevoscript block.\nIssues: ${[
        ...errorDiagnostics.map((e) => `L${e.line}:${e.col} ${e.message}`),
        ...(hasLookaheadRisk ? compiled.repaintAudit.reasons : []),
      ].join('; ')}\n\n\`\`\`mevoscript\n${trimmed}\n\`\`\``
    : null;

  return {
    source: trimmed,
    compiled,
    errorDiagnostics,
    warningDiagnostics,
    repaintAudit: compiled.repaintAudit,
    hasLookaheadRisk,
    readyToAttach,
    repairPrompt,
  };
}

/**
 * Applies conservative deterministic repairs for common LLM MEVO Script v1.0 syntax slips
 * (missing `//@version=1` directive or Pine v5 `//@version=5` -> `//@version=1`, missing `indicator(...)` header)
 * before falling back to an AI repair pass when real semantic errors exist.
 */
export function applySafeMevoScriptHeaderFix(source: string): {
  repairedSource: string;
  changed: boolean;
  inspection: MevoScriptInspectionResult;
} {
  let code = source.replace(/\r\n/g, '\n').trim();
  let changed = false;

  if (/^\/\/@version=[23456]\b/m.test(code)) {
    code = code.replace(/^\/\/@version=[23456]\b/m, '//@version=1');
    changed = true;
  } else if (!code.includes('//@version=1')) {
    code = `//@version=1\n${code}`;
    changed = true;
  }

  if (/\bstudy\s*\(/.test(code) && !/\bindicator\s*\(/.test(code)) {
    code = code.replace(/\bstudy\s*\(/, 'indicator(');
    changed = true;
  }

  if (!/^\s*indicator\s*\(/m.test(code)) {
    code = code.replace('//@version=1', '//@version=1\nindicator("Custom Indicator", overlay = true)');
    changed = true;
  }

  return {
    repairedSource: code,
    changed,
    inspection: inspectMevoScriptSource(code),
  };
}

export function buildIndicatorConfigFromCompiledScript(params: {
  scriptId: string;
  source: string;
  compiled: CompiledScript;
}): IndicatorConfig | null {
  if (!params.compiled.isValid) return null;
  const defaultParams: Record<string, number | string | boolean> = {};
  for (const inp of params.compiled.inputs) {
    defaultParams[inp.id] = inp.defaultValue;
  }
  return {
    uid: `ms_${params.scriptId}_${Date.now().toString(36).slice(2, 6)}`,
    id: `mevo_${params.scriptId}`,
    period: Number(defaultParams.len ?? defaultParams.length ?? 14),
    color: params.compiled.plots[0]?.color || '#2EC4B6',
    width: params.compiled.plots[0]?.lineWidth || 1.6,
    visible: true,
    kind: 'mevo-script',
    scriptId: params.scriptId,
    scriptName: params.compiled.name || 'AI Indicator',
    scriptSource: params.source.trim(),
    scriptLangVersion: params.compiled.version || '1.0',
    scriptOverlay: params.compiled.overlay,
    params: defaultParams,
  };
}

export interface ExtractedMevoScriptInspectionSummary {
  blockCount: number;
  inspections: MevoScriptInspectionResult[];
  repaintWarnings: string[];
  hasLookaheadRisk: boolean;
  hasCompileErrors: boolean;
}

/**
 * Extracts fenced MEVO Script / Pine blocks (or standalone `//@version=1` code)
 * from prompts or attachments and inspects each block with the real compiler.
 */
export function extractAndInspectMevoScriptBlocks(
  text: string
): ExtractedMevoScriptInspectionSummary {
  const blocks: string[] = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  for (let m = fenceRegex.exec(text); m !== null; m = fenceRegex.exec(text)) {
    const lang = (m[1] || '').toLowerCase();
    const code = m[2] || '';
    if (
      lang === 'mevoscript' ||
      lang === 'pine' ||
      lang === 'pinescript' ||
      /\/\/@version\s*=/i.test(code) ||
      /^\s*(?:indicator|study)\s*\(/m.test(code)
    ) {
      blocks.push(code);
    }
  }

  if (blocks.length === 0 && /\/\/@version\s*=/.test(text)) {
    const idx = text.indexOf('//@version');
    if (idx >= 0) {
      blocks.push(text.slice(idx));
    }
  }

  const inspections = blocks.map((src) => inspectMevoScriptSource(src));
  const repaintWarnings: string[] = [];
  let hasLookaheadRisk = false;
  let hasCompileErrors = false;

  for (const res of inspections) {
    if (res.errorDiagnostics.length > 0) hasCompileErrors = true;
    if (res.hasLookaheadRisk || res.repaintAudit.rating === 'REPAINT_RISK') {
      if (res.hasLookaheadRisk) hasLookaheadRisk = true;
      for (const reason of res.repaintAudit.reasons) {
        if (reason && !repaintWarnings.includes(reason)) {
          repaintWarnings.push(reason);
        }
      }
      if (res.hasLookaheadRisk && res.repaintAudit.reasons.length === 0) {
        repaintWarnings.push('Future/negative bar lookahead risk detected in MEVO Script source.');
      }
    }
  }

  return {
    blockCount: inspections.length,
    inspections,
    repaintWarnings,
    hasLookaheadRisk,
    hasCompileErrors,
  };
}

