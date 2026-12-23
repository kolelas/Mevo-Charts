/**
 * MEVO Script v1.0 — Sandboxed Deterministic Runtime Engine
 * 
 * Bar-by-bar causal interpreter executing compiled MEVO Script AST.
 * Enforces:
 * - Bounded step count (MAX_STEPS = 400_000)
 * - Bounded loop iterations (MAX_LOOP_ITERS = 200)
 * - Maximum historical lookback (MAX_LOOKBACK = 500)
 * - Zero future-bar lookahead
 * - Zero access to window, document, network, or eval/new Function
 */

import type { Bar } from '../../types/mevo';
import {
  calcATR,
  calcBB,
  calcCCI,
  calcDonchian,
  calcEMA,
  calcHMA,
  calcKAMA,
  calcMACD,
  calcMFI,
  calcOBV,
  calcRSI,
  calcSessionVWAP,
  calcSMA,
  calcStoch,
  calcWMA,
} from '../indicators';
import { MAX_LOOKBACK, SemanticAnalyzer } from './analyzer';
import { Lexer } from './lexer';
import { Parser } from './parser';
import {
  calcHighest,
  calcLinreg,
  calcLowest,
  calcPivotHighSeries,
  calcPivotLowSeries,
  calcRMA,
  calcStdev,
  calcSupertrendSeries,
  calcVWMA,
  colorWithAlpha,
  MEVO_COLORS,
} from './stdlib';
import type {
  CallExprNode,
  CompiledScript,
  ExprNode,
  MevoDiagnostic,
  ScriptExecutionResult,
  ScriptMarkerDef,
  ScriptPlotDef,
  ScriptPlotOutput,
  StmtNode,
} from './types';

export const MAX_STEPS = 400_000;
export const MAX_LOOP_ITERS = 200;
export const MAX_CALL_DEPTH = 32;

export function hashString(str: string): string {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 33) ^ str.charCodeAt(i);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Compiles MEVO Script source into validated AST and extracted metadata.
 */
export function compileMevoScript(source: string): CompiledScript {
  const hash = hashString(source);
  const lexer = new Lexer(source);
  const { tokens, diagnostics: lexDiags } = lexer.tokenize();

  const parser = new Parser(tokens);
  const { program, diagnostics: parseDiags } = parser.parse();

  const analyzer = new SemanticAnalyzer(program);
  const {
    inputs,
    plots,
    hlines,
    diagnostics: semDiags,
    repaintAudit,
    indicatorName,
    overlay,
    shortTitle,
  } = analyzer.analyze();

  const allDiagnostics = [...lexDiags, ...parseDiags, ...semDiags];
  const hasErrors = allDiagnostics.some((d) => d.severity === 'error');

  return {
    source,
    version: program.version,
    ast: program,
    inputs,
    plots,
    hlines,
    diagnostics: allDiagnostics,
    repaintAudit,
    isValid: !hasErrors,
    overlay,
    name: indicatorName,
    shortTitle,
    hash,
  };
}

// ============================================================
// Execution State & Scope
// ============================================================

interface Scope {
  vars: Map<string, unknown>;
  parent?: Scope;
}

class ExecutionTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExecutionTimeoutError';
  }
}

class LookaheadViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LookaheadViolationError';
  }
}

export interface SymbolRuntimeInfo {
  symbol: string;
  mintick?: number;
  pointvalue?: number;
}

export function executeMevoScript(
  compiled: CompiledScript,
  bars: Bar[],
  paramOverrides: Record<string, number | string | boolean> = {},
  symbolInfo: SymbolRuntimeInfo = { symbol: 'CHART', mintick: 0.01, pointvalue: 1 }
): ScriptExecutionResult {
  const startTime = performance.now();
  const n = bars.length;

  const defaultMeta = {
    name: compiled.name || 'Custom Indicator',
    overlay: compiled.overlay,
    shortTitle: compiled.shortTitle,
  };

  if (!compiled.isValid || !compiled.ast || n === 0) {
    return {
      success: false,
      executionMs: 0,
      stepsExecuted: 0,
      barCount: n,
      plots: [],
      hlines: compiled.hlines,
      markers: [],
      diagnostics: compiled.diagnostics,
      repaintAudit: compiled.repaintAudit,
      indicatorMeta: defaultMeta,
    };
  }

  // Pre-resolve input values combining defaults and overrides
  const resolvedInputs = new Map<string, unknown>();
  for (const inp of compiled.inputs) {
    const override = paramOverrides[inp.id];
    if (override !== undefined) {
      resolvedInputs.set(inp.id, override);
    } else {
      resolvedInputs.set(inp.id, inp.defaultValue);
    }
  }

  // Pre-calculate common series arrays for ultra-fast vector math
  const opens = bars.map((b) => b.o);
  const highs = bars.map((b) => b.h);
  const lows = bars.map((b) => b.l);
  const closes = bars.map((b) => b.c);
  const volumes = bars.map((b) => Math.max(0, b.v));
  const times = bars.map((b) => b.t);
  const hl2s = bars.map((b) => (b.h + b.l) / 2);
  const hlc3s = bars.map((b) => (b.h + b.l + b.c) / 3);
  const ohlc4s = bars.map((b) => (b.o + b.h + b.l + b.c) / 4);
  const deltas = bars.map((b) => b.delta ?? 0);
  const takerBuys = bars.map((b) => b.buyVol ?? 0);
  const takerSells = bars.map((b) => b.sellVol ?? 0);

  // Plot buffers
  const plotBuffers = new Map<
    string,
    {
      def: ScriptPlotDef;
      values: (number | null)[];
      colors: (string | null)[];
    }
  >();

  for (const p of compiled.plots) {
    plotBuffers.set(p.id, {
      def: p,
      values: new Array(n).fill(null),
      colors: new Array(n).fill(null),
    });
  }

  const markers: ScriptMarkerDef[] = [];
  const persistentVars = new Map<string, unknown>();
  const seriesHistory = new Map<string, (number | boolean | null)[]>();
  const crossPrev = new Map<string, [number | null, number | null]>();
  const customFunctions = new Map<string, { params: string[]; body: StmtNode }>();

  const recordHistory = (name: string, val: unknown, barIdx: number) => {
    let arr = seriesHistory.get(name);
    if (!arr) {
      arr = new Array(n).fill(null);
      seriesHistory.set(name, arr);
    }
    if (typeof val === 'number') {
      arr[barIdx] = Number.isFinite(val) ? val : null;
    } else if (typeof val === 'boolean') {
      arr[barIdx] = val;
    } else {
      arr[barIdx] = null;
    }
  };

  // Register user functions
  for (const s of compiled.ast.statements) {
    if (s.type === 'FnDeclStmt') {
      customFunctions.set(s.name, { params: s.params, body: s.body });
    }
  }

  // Precomputed TA call cache (memoizes series by source + param signature)
  const taCache = new Map<string, unknown>();

  let stepCount = 0;
  let callDepth = 0;
  const diagnostics: MevoDiagnostic[] = [...compiled.diagnostics];

  try {
    // Bar-by-bar causal loop
    for (let barIdx = 0; barIdx < n; barIdx++) {
      const isFirst = barIdx === 0;
      const isLast = barIdx === n - 1;

      // Create bar-level environment
      const barVars = new Map<string, unknown>();

      // Populate resolved inputs
      for (const [k, v] of resolvedInputs.entries()) {
        barVars.set(k, v);
      }

      // Populate persistent vars
      for (const [k, v] of persistentVars.entries()) {
        barVars.set(k, v);
      }

      // Built-in bar properties
      barVars.set('open', opens[barIdx]);
      barVars.set('high', highs[barIdx]);
      barVars.set('low', lows[barIdx]);
      barVars.set('close', closes[barIdx]);
      barVars.set('volume', volumes[barIdx]);
      barVars.set('time', times[barIdx]);
      barVars.set('hl2', hl2s[barIdx]);
      barVars.set('hlc3', hlc3s[barIdx]);
      barVars.set('ohlc4', ohlc4s[barIdx]);
      barVars.set('bar_index', barIdx);
      barVars.set('bar_delta', deltas[barIdx]);
      barVars.set('taker_buy_vol', takerBuys[barIdx]);
      barVars.set('taker_sell_vol', takerSells[barIdx]);
      barVars.set('has_verified_delta', bars[barIdx].hasVerifiedTakerDelta ?? false);

      // Namespaces
      const barstate = {
        is_first: isFirst,
        is_last: isLast,
        is_history: !isLast,
        is_realtime: isLast,
        is_confirmed: !isLast,
      };
      barVars.set('barstate', barstate);

      const syminfo = {
        symbol: symbolInfo.symbol,
        ticker: symbolInfo.symbol,
        mintick: symbolInfo.mintick ?? 0.01,
        pointvalue: symbolInfo.pointvalue ?? 1,
      };
      barVars.set('syminfo', syminfo);

      const colorObj: Record<string, unknown> = {
        ...MEVO_COLORS,
        new: (c: string, a: number) => colorWithAlpha(c, a),
      };
      barVars.set('color', colorObj);

      const mathObj = {
        abs: Math.abs,
        max: Math.max,
        min: Math.min,
        round: Math.round,
        floor: Math.floor,
        ceil: Math.ceil,
        sqrt: Math.sqrt,
        pow: Math.pow,
        log: Math.log,
        exp: Math.exp,
        sign: Math.sign,
        sin: Math.sin,
        cos: Math.cos,
        tan: Math.tan,
      };
      barVars.set('math', mathObj);

      barVars.set('plot', {
        style_line: 'line',
        style_stepline: 'stepline',
        style_histogram: 'histogram',
        style_columns: 'columns',
        style_circles: 'circles',
      });
      barVars.set('hline', {
        style_solid: 'solid',
        style_dashed: 'dashed',
        style_dotted: 'dotted',
      });
      barVars.set('shape', {
        circle: 'circle',
        square: 'square',
        triangle_up: 'triangle_up',
        triangle_down: 'triangle_down',
        cross: 'cross',
        arrow_up: 'arrow_up',
        arrow_down: 'arrow_down',
        diamond: 'diamond',
      });
      barVars.set('location', {
        abovebar: 'abovebar',
        belowbar: 'belowbar',
        top: 'top',
        bottom: 'bottom',
        absolute: 'absolute',
      });

      // Plot & Marker helper objects
      let plotCounter = 0;

      // Interpreter Context for this bar
      const ctx: RuntimeContext = {
        barIdx,
        bars,
        opens,
        highs,
        lows,
        closes,
        volumes,
        times,
        hl2s,
        hlc3s,
        ohlc4s,
        deltas,
        takerBuys,
        takerSells,
        taCache,
        seriesHistory,
        crossPrev,
        persistentVars,
        recordHistory: (name: string, val: unknown) => recordHistory(name, val, barIdx),
        step: () => {
          stepCount++;
          if (stepCount > MAX_STEPS) {
            throw new ExecutionTimeoutError(
              `Script exceeded step budget of ${MAX_STEPS} operations. Possible infinite loop or excessive calculation complexity.`
            );
          }
        },
        enterCall: () => {
          callDepth++;
          if (callDepth > MAX_CALL_DEPTH) {
            throw new ExecutionTimeoutError(
              `Script exceeded maximum function call depth (${MAX_CALL_DEPTH}). Possible infinite recursion.`
            );
          }
        },
        exitCall: () => {
          if (callDepth > 0) callDepth--;
        },
        getHistory: (target: unknown, offset: number): unknown => {
          if (!Number.isFinite(offset)) {
            return null;
          }
          if (offset < 0) {
            throw new LookaheadViolationError(
              `Negative history offset [${offset}] is prohibited. Lookahead into future candles is strictly rejected.`
            );
          }
          if (offset > MAX_LOOKBACK) {
            offset = MAX_LOOKBACK;
          }
          const targetIdx = barIdx - offset;
          if (targetIdx < 0) return null;

          if (Array.isArray(target)) {
            return target[targetIdx] ?? null;
          }
          if (target === opens) return opens[targetIdx];
          if (target === highs) return highs[targetIdx];
          if (target === lows) return lows[targetIdx];
          if (target === closes) return closes[targetIdx];
          if (target === volumes) return volumes[targetIdx];
          if (target === times) return times[targetIdx];

          return null;
        },
        recordPlot: (
          plotId: string | undefined,
          val: number | null,
          color?: string,
          _title?: string
        ) => {
          let targetId = plotId;
          if (!targetId) {
            targetId = `plot_${plotCounter}`;
            plotCounter++;
          }
          const buf = plotBuffers.get(targetId);
          if (buf) {
            buf.values[barIdx] = val != null && Number.isFinite(val) ? val : null;
            if (color) buf.colors[barIdx] = color;
          }
        },
        recordMarker: (
          cond: boolean,
          text?: string,
          shape: ScriptMarkerDef['shape'] = 'triangle_up',
          color = '#2EC4B6',
          pos: ScriptMarkerDef['position'] = 'belowbar'
        ) => {
          if (cond) {
            const price = pos === 'belowbar' ? lows[barIdx] : highs[barIdx];
            markers.push({
              barIndex: barIdx,
              time: times[barIdx],
              price,
              text,
              shape,
              color,
              position: pos,
            });
          }
        },
      };

      // Execute program statements for barIdx
      for (const stmt of compiled.ast.statements) {
        executeStatement(stmt, barVars, ctx, customFunctions, isFirst);
      }

      // Sync persistent vars
      for (const [k] of persistentVars.entries()) {
        if (barVars.has(k)) {
          persistentVars.set(k, barVars.get(k));
        }
      }
    }

    const elapsed = performance.now() - startTime;

    const plotOutputs: ScriptPlotOutput[] = [];
    for (const [, buf] of plotBuffers.entries()) {
      plotOutputs.push({
        id: buf.def.id,
        title: buf.def.title,
        color: buf.def.color,
        style: buf.def.style,
        lineWidth: buf.def.lineWidth,
        overlay: buf.def.overlay,
        values: buf.values,
        colors: buf.colors,
      });
    }

    return {
      success: true,
      executionMs: Math.round(elapsed * 100) / 100,
      stepsExecuted: stepCount,
      barCount: n,
      plots: plotOutputs,
      hlines: compiled.hlines,
      markers,
      diagnostics,
      repaintAudit: compiled.repaintAudit,
      indicatorMeta: defaultMeta,
    };
  } catch (err) {
    const elapsed = performance.now() - startTime;
    const msg = err instanceof Error ? err.message : String(err);
    diagnostics.push({
      severity: 'error',
      message: `Runtime Error: ${msg}`,
      line: 1,
      col: 1,
      endLine: 1,
      endCol: 1,
    });

    return {
      success: false,
      executionMs: Math.round(elapsed * 100) / 100,
      stepsExecuted: stepCount,
      barCount: n,
      plots: [],
      hlines: compiled.hlines,
      markers: [],
      diagnostics,
      repaintAudit: compiled.repaintAudit,
      indicatorMeta: defaultMeta,
    };
  }
}

// ============================================================
// Statement & Expression Evaluators
// ============================================================

interface RuntimeContext {
  barIdx: number;
  bars: Bar[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
  times: number[];
  hl2s: number[];
  hlc3s: number[];
  ohlc4s: number[];
  deltas: number[];
  takerBuys: number[];
  takerSells: number[];
  taCache: Map<string, unknown>;
  seriesHistory: Map<string, (number | boolean | null)[]>;
  crossPrev: Map<string, [number | null, number | null]>;
  persistentVars: Map<string, unknown>;
  recordHistory: (name: string, val: unknown) => void;
  step: () => void;
  enterCall: () => void;
  exitCall: () => void;
  getHistory: (target: unknown, offset: number) => unknown;
  recordPlot: (plotId: string | undefined, val: number | null, color?: string, title?: string) => void;
  recordMarker: (
    cond: boolean,
    text?: string,
    shape?: ScriptMarkerDef['shape'],
    color?: string,
    pos?: ScriptMarkerDef['position']
  ) => void;
}

function executeStatement(
  stmt: StmtNode,
  scope: Map<string, unknown>,
  ctx: RuntimeContext,
  fns: Map<string, { params: string[]; body: StmtNode }>,
  isFirstBar: boolean
): unknown {
  ctx.step();

  switch (stmt.type) {
    case 'IndicatorDecl':
      // Already extracted at compile time
      return null;

    case 'VarDeclStmt':
      if (stmt.isPersistent) {
        if (!ctx.persistentVars.has(stmt.name)) {
          const initVal = evaluateExpression(stmt.init, scope, ctx, fns);
          ctx.persistentVars.set(stmt.name, initVal);
          scope.set(stmt.name, initVal);
        } else if (!scope.has(stmt.name)) {
          scope.set(stmt.name, ctx.persistentVars.get(stmt.name));
        }
        ctx.recordHistory(stmt.name, scope.get(stmt.name));
      } else {
        const val = evaluateExpression(stmt.init, scope, ctx, fns);
        scope.set(stmt.name, val);
        ctx.recordHistory(stmt.name, val);
      }
      return null;

    case 'AssignStmt': {
      const assignVal = evaluateExpression(stmt.value, scope, ctx, fns);
      scope.set(stmt.name, assignVal);
      if (ctx.persistentVars.has(stmt.name)) {
        ctx.persistentVars.set(stmt.name, assignVal);
      }
      ctx.recordHistory(stmt.name, assignVal);
      return null;
    }

    case 'ReassignStmt': {
      const reassignVal = evaluateExpression(stmt.value, scope, ctx, fns);
      scope.set(stmt.name, reassignVal);
      if (ctx.persistentVars.has(stmt.name)) {
        ctx.persistentVars.set(stmt.name, reassignVal);
      }
      ctx.recordHistory(stmt.name, reassignVal);
      return null;
    }

    case 'MultiAssignStmt': {
      const tupleVal = evaluateExpression(stmt.value, scope, ctx, fns);
      if (Array.isArray(tupleVal)) {
        for (let i = 0; i < stmt.names.length; i++) {
          const item = tupleVal[i] ?? null;
          scope.set(stmt.names[i], item);
          ctx.recordHistory(stmt.names[i], item);
        }
      }
      return null;
    }

    case 'FnDeclStmt':
      // Registered before execution
      return null;

    case 'IfStmt':
      const cond = Boolean(evaluateExpression(stmt.condition, scope, ctx, fns));
      if (cond) {
        return executeStatement(stmt.consequent, scope, ctx, fns, isFirstBar);
      } else if (stmt.alternate) {
        return executeStatement(stmt.alternate, scope, ctx, fns, isFirstBar);
      }
      return null;

    case 'ForStmt':
      const fromVal = Number(evaluateExpression(stmt.from, scope, ctx, fns));
      const toVal = Number(evaluateExpression(stmt.to, scope, ctx, fns));
      const stepVal = stmt.step ? Number(evaluateExpression(stmt.step, scope, ctx, fns)) : 1;

      let iters = 0;
      if (stepVal > 0) {
        for (let i = fromVal; i <= toVal; i += stepVal) {
          iters++;
          if (iters > MAX_LOOP_ITERS) break;
          scope.set(stmt.iterator, i);
          const res = executeStatement(stmt.body, scope, ctx, fns, isFirstBar);
          if (res !== undefined && res !== null) return res;
        }
      } else if (stepVal < 0) {
        for (let i = fromVal; i >= toVal; i += stepVal) {
          iters++;
          if (iters > MAX_LOOP_ITERS) break;
          scope.set(stmt.iterator, i);
          const res = executeStatement(stmt.body, scope, ctx, fns, isFirstBar);
          if (res !== undefined && res !== null) return res;
        }
      }
      return null;

    case 'ReturnStmt':
      return stmt.value ? evaluateExpression(stmt.value, scope, ctx, fns) : null;

    case 'BlockStmt':
      for (const s of stmt.statements) {
        const res = executeStatement(s, scope, ctx, fns, isFirstBar);
        if (res !== undefined && res !== null) return res;
      }
      return null;

    case 'ExprStmt':
      evaluateExpression(stmt.expr, scope, ctx, fns);
      return null;
  }
}

function evaluateExpression(
  expr: ExprNode,
  scope: Map<string, unknown>,
  ctx: RuntimeContext,
  fns: Map<string, { params: string[]; body: StmtNode }>
): unknown {
  ctx.step();

  switch (expr.type) {
    case 'LiteralExpr':
      return expr.value;

    case 'IdentifierExpr': {
      if (scope.has(expr.name)) return scope.get(expr.name);
      // Special series aliases
      if (expr.name === 'open') return ctx.opens[ctx.barIdx];
      if (expr.name === 'high') return ctx.highs[ctx.barIdx];
      if (expr.name === 'low') return ctx.lows[ctx.barIdx];
      if (expr.name === 'close') return ctx.closes[ctx.barIdx];
      if (expr.name === 'volume') return ctx.volumes[ctx.barIdx];
      if (expr.name === 'time') return ctx.times[ctx.barIdx];
      if (expr.name === 'hl2') return ctx.hl2s[ctx.barIdx];
      if (expr.name === 'hlc3') return ctx.hlc3s[ctx.barIdx];
      if (expr.name === 'ohlc4') return ctx.ohlc4s[ctx.barIdx];
      return null;
    }

    case 'MemberExpr': {
      const prop = expr.property;
      if (prop === '__proto__' || prop === 'constructor' || prop === 'prototype') {
        return null;
      }
      const obj = evaluateExpression(expr.object, scope, ctx, fns) as Record<string, unknown> | null;
      if (obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, prop)) {
        return obj[prop];
      }
      return null;
    }

    case 'IndexExpr': {
      // Historical indexing e.g. close[1]
      const target = getIndexableTarget(expr.target, scope, ctx, fns);
      const offset = Number(evaluateExpression(expr.offset, scope, ctx, fns));
      return ctx.getHistory(target, offset);
    }

    case 'UnaryExpr': {
      const val = evaluateExpression(expr.argument, scope, ctx, fns);
      if (expr.op === '-') return -(Number(val) || 0);
      if (expr.op === '!' || expr.op === 'not') return !val;
      return val;
    }

    case 'BinaryExpr': {
      const left = evaluateExpression(expr.left, scope, ctx, fns);
      const right = evaluateExpression(expr.right, scope, ctx, fns);

      switch (expr.op) {
        case '+':
          if (typeof left === 'string' || typeof right === 'string') return `${left ?? ''}${right ?? ''}`;
          if (left == null || right == null) return null;
          return Number(left) + Number(right);
        case '-':
          if (left == null || right == null) return null;
          return Number(left) - Number(right);
        case '*':
          if (left == null || right == null) return null;
          return Number(left) * Number(right);
        case '/':
          if (left == null || right == null || Number(right) === 0) return null;
          return Number(left) / Number(right);
        case '%':
          if (left == null || right == null || Number(right) === 0) return null;
          return Number(left) % Number(right);
        case '==':
          return left === right;
        case '!=':
          return left !== right;
        case '<':
          if (left == null || right == null) return false;
          return Number(left) < Number(right);
        case '<=':
          if (left == null || right == null) return false;
          return Number(left) <= Number(right);
        case '>':
          if (left == null || right == null) return false;
          return Number(left) > Number(right);
        case '>=':
          if (left == null || right == null) return false;
          return Number(left) >= Number(right);
        case 'and':
          return Boolean(left) && Boolean(right);
        case 'or':
          return Boolean(left) || Boolean(right);
      }
      return null;
    }

    case 'TernaryExpr': {
      const cond = Boolean(evaluateExpression(expr.condition, scope, ctx, fns));
      return cond
        ? evaluateExpression(expr.consequent, scope, ctx, fns)
        : evaluateExpression(expr.alternate, scope, ctx, fns);
    }

    case 'TupleExpr':
      return expr.elements.map((el) => evaluateExpression(el, scope, ctx, fns));

    case 'CallExpr':
      return evaluateCall(expr, scope, ctx, fns);
  }
}

function getIndexableTarget(
  expr: ExprNode,
  scope: Map<string, unknown>,
  ctx: RuntimeContext,
  fns: Map<string, { params: string[]; body: StmtNode }>
): unknown {
  if (expr.type === 'IdentifierExpr') {
    if (expr.name === 'open') return ctx.opens;
    if (expr.name === 'high') return ctx.highs;
    if (expr.name === 'low') return ctx.lows;
    if (expr.name === 'close') return ctx.closes;
    if (expr.name === 'volume') return ctx.volumes;
    if (expr.name === 'time') return ctx.times;
    if (expr.name === 'hl2') return ctx.hl2s;
    if (expr.name === 'hlc3') return ctx.hlc3s;
    if (expr.name === 'ohlc4') return ctx.ohlc4s;
    if (expr.name === 'bar_delta') return ctx.deltas;
    if (expr.name === 'taker_buy_vol') return ctx.takerBuys;
    if (expr.name === 'taker_sell_vol') return ctx.takerSells;
    if (ctx.seriesHistory.has(expr.name)) return ctx.seriesHistory.get(expr.name);
    if (scope.has(expr.name)) return scope.get(expr.name);
  }
  return evaluateExpression(expr, scope, ctx, fns);
}

function evaluateCall(
  call: CallExprNode,
  scope: Map<string, unknown>,
  ctx: RuntimeContext,
  fns: Map<string, { params: string[]; body: StmtNode }>
): unknown {
  const calleeStr = getCalleeString(call.callee);

  // Evaluate positional & named arguments using null-prototype map to prevent prototype pollution
  const evaluatedArgs: unknown[] = [];
  const namedArgs: Record<string, unknown> = Object.create(null);

  for (const arg of call.args) {
    if (arg.type === 'NamedArg') {
      const val = evaluateExpression(arg.value, scope, ctx, fns);
      if (arg.name !== '__proto__' && arg.name !== 'constructor' && arg.name !== 'prototype') {
        namedArgs[arg.name] = val;
      }
    } else {
      evaluatedArgs.push(evaluateExpression(arg, scope, ctx, fns));
    }
  }

  // Built-in plot(...)
  if (calleeStr === 'plot') {
    const val = evaluatedArgs[0] as number | null;
    const title = (namedArgs.title as string) || (evaluatedArgs[1] as string) || '';
    const color = (namedArgs.color as string) || (evaluatedArgs[2] as string) || undefined;
    ctx.recordPlot(undefined, val, color, title);
    return null;
  }

  // Built-in hline(...)
  if (calleeStr === 'hline') {
    // Static definition, handled at compile time
    return null;
  }

  // Built-in plotshape(...) or marker(...)
  if (calleeStr === 'plotshape' || calleeStr === 'marker') {
    const cond = Boolean(evaluatedArgs[0]);
    const text = (namedArgs.text as string) || (evaluatedArgs[5] as string) || '';
    const color = (namedArgs.color as string) || (evaluatedArgs[4] as string) || '#2EC4B6';
    const rawShape = (namedArgs.style as string) || (namedArgs.shape as string) || (evaluatedArgs[2] as string) || 'triangle_up';
    const rawLoc = (namedArgs.location as string) || (evaluatedArgs[3] as string) || 'belowbar';
    const validShapes: ScriptMarkerDef['shape'][] = [
      'circle',
      'square',
      'triangle_up',
      'triangle_down',
      'cross',
      'arrow_up',
      'arrow_down',
      'diamond',
    ];
    const shape: ScriptMarkerDef['shape'] = validShapes.includes(rawShape as ScriptMarkerDef['shape'])
      ? (rawShape as ScriptMarkerDef['shape'])
      : 'triangle_up';
    const pos: ScriptMarkerDef['position'] =
      rawLoc === 'abovebar' || rawLoc === 'top' || rawLoc === 'bottom' || rawLoc === 'absolute'
        ? rawLoc
        : 'belowbar';
    ctx.recordMarker(cond, text, shape, color, pos);
    return null;
  }

  // Built-in na(x), nz(x, replacement), iff(c, t, f)
  if (calleeStr === 'na') {
    const v = evaluatedArgs[0];
    return v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v));
  }
  if (calleeStr === 'nz') {
    const v = evaluatedArgs[0];
    const repl = evaluatedArgs[1] !== undefined ? evaluatedArgs[1] : 0;
    return v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v)) ? repl : v;
  }
  if (calleeStr === 'iff') {
    return evaluatedArgs[0] ? evaluatedArgs[1] : evaluatedArgs[2];
  }

  // Built-in color.new(c, a)
  if (calleeStr === 'color.new') {
    const c = String(evaluatedArgs[0] ?? '#2563EB');
    const a = Number(evaluatedArgs[1] ?? 1);
    return colorWithAlpha(c, a);
  }

  // Check technical analysis functions (ta.*)
  if (calleeStr.startsWith('ta.')) {
    return evaluateTaFunction(calleeStr, call, evaluatedArgs, namedArgs, ctx);
  }

  // Check user-defined function
  if (fns.has(calleeStr)) {
    const userFn = fns.get(calleeStr)!;
    const fnScope = new Map<string, unknown>(scope);
    for (let i = 0; i < userFn.params.length; i++) {
      const p = userFn.params[i];
      fnScope.set(p, evaluatedArgs[i] !== undefined ? evaluatedArgs[i] : namedArgs[p]);
    }
    ctx.enterCall();
    try {
      return executeStatement(userFn.body, fnScope, ctx, fns, false);
    } finally {
      ctx.exitCall();
    }
  }

  return null;
}

/**
 * Resolves a TA source argument AST node to either:
 * - A precomputed built-in OHLCV/delta series (cached O(n))
 * - A dynamically tracked user-variable series (causal prefix up to barIdx)
 */
function resolveTaSource(
  argNode: CallExprNode['args'][number] | undefined,
  fallbackKey: string,
  fallbackArr: number[],
  ctx: RuntimeContext
): { key: string; isDerived: boolean; fullArr?: number[]; prefixArr?: (number | null)[] } {
  const expr = argNode && argNode.type === 'NamedArg' ? argNode.value : argNode;
  if (expr && expr.type === 'IdentifierExpr') {
    switch (expr.name) {
      case 'open': return { key: 'open', isDerived: false, fullArr: ctx.opens };
      case 'high': return { key: 'high', isDerived: false, fullArr: ctx.highs };
      case 'low': return { key: 'low', isDerived: false, fullArr: ctx.lows };
      case 'close': return { key: 'close', isDerived: false, fullArr: ctx.closes };
      case 'volume': return { key: 'volume', isDerived: false, fullArr: ctx.volumes };
      case 'hl2': return { key: 'hl2', isDerived: false, fullArr: ctx.hl2s };
      case 'hlc3': return { key: 'hlc3', isDerived: false, fullArr: ctx.hlc3s };
      case 'ohlc4': return { key: 'ohlc4', isDerived: false, fullArr: ctx.ohlc4s };
      case 'bar_delta': return { key: 'bar_delta', isDerived: false, fullArr: ctx.deltas };
      case 'taker_buy_vol': return { key: 'taker_buy_vol', isDerived: false, fullArr: ctx.takerBuys };
      case 'taker_sell_vol': return { key: 'taker_sell_vol', isDerived: false, fullArr: ctx.takerSells };
      default: {
        const hist = ctx.seriesHistory.get(expr.name);
        if (hist) {
          const prefix: (number | null)[] = new Array(ctx.barIdx + 1);
          for (let k = 0; k <= ctx.barIdx; k++) {
            const v = hist[k];
            prefix[k] = typeof v === 'number' && Number.isFinite(v) ? v : null;
          }
          return { key: `var:${expr.name}`, isDerived: true, prefixArr: prefix };
        }
      }
    }
  }
  return { key: fallbackKey, isDerived: false, fullArr: fallbackArr };
}

function calcCausalNullableSMA(prefix: (number | null)[], length: number): number | null {
  const end = prefix.length - 1;
  if (length < 1 || end < length - 1) return null;
  let sum = 0;
  for (let j = end - length + 1; j <= end; j++) {
    const v = prefix[j];
    if (v == null || !Number.isFinite(v)) return null;
    sum += v;
  }
  return sum / length;
}

function calcCausalNullableStdev(prefix: (number | null)[], length: number): number | null {
  const mean = calcCausalNullableSMA(prefix, length);
  if (mean == null || length < 2) return null;
  const end = prefix.length - 1;
  let varSum = 0;
  for (let j = end - length + 1; j <= end; j++) {
    const v = prefix[j]!;
    varSum += Math.pow(v - mean, 2);
  }
  return Math.sqrt(varSum / length);
}

/**
 * High-performance vector cached TA function evaluator.
 * Memoizes built-in series results by source + parameter signature (O(n) total),
 * and evaluates derived user-variable series causally from recorded bar history.
 */
function evaluateTaFunction(
  name: string,
  call: CallExprNode,
  args: unknown[],
  named: Record<string, unknown>,
  ctx: RuntimeContext
): unknown {
  const i = ctx.barIdx;

  switch (name) {
    case 'ta.sma': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 14)));
      if (srcInfo.isDerived && srcInfo.prefixArr) {
        return calcCausalNullableSMA(srcInfo.prefixArr, len);
      }
      const cacheKey = `sma_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcSMA(srcInfo.fullArr!, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.ema': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 20)));
      if (srcInfo.isDerived && srcInfo.prefixArr) {
        const series = calcEMA(srcInfo.prefixArr, len);
        return series[i] ?? null;
      }
      const cacheKey = `ema_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcEMA(srcInfo.fullArr!, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.wma': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 21)));
      if (srcInfo.isDerived && srcInfo.prefixArr) {
        const end = srcInfo.prefixArr.length - 1;
        if (end < len - 1) return null;
        let s = 0;
        const denom = (len * (len + 1)) / 2;
        for (let j = 0; j < len; j++) {
          const v = srcInfo.prefixArr[end - len + 1 + j];
          if (v == null) return null;
          s += v * (j + 1);
        }
        return s / denom;
      }
      const cacheKey = `wma_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcWMA(srcInfo.fullArr!, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.hma': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(2, Math.round(Number(args[1] ?? named.length ?? 16)));
      const src = srcInfo.fullArr ?? ctx.closes;
      const cacheKey = `hma_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcHMA(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.kama': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const er = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 10)));
      const fast = Math.max(1, Math.round(Number(args[2] ?? 2)));
      const slow = Math.max(1, Math.round(Number(args[3] ?? 30)));
      const cacheKey = `kama_${srcInfo.key}_${er}_${fast}_${slow}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcKAMA(srcInfo.fullArr ?? ctx.closes, er, fast, slow);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.rma': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 14)));
      if (srcInfo.isDerived && srcInfo.prefixArr) {
        return calcRMA(srcInfo.prefixArr, len)[i] ?? null;
      }
      const cacheKey = `rma_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcRMA(srcInfo.fullArr!, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.vwma': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 20)));
      const cacheKey = `vwma_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcVWMA(srcInfo.fullArr ?? ctx.closes, ctx.volumes, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.rsi': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 14)));
      const cacheKey = `rsi_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcRSI(srcInfo.fullArr ?? ctx.closes, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.atr': {
      const len = Math.max(1, Math.round(Number(args[0] ?? named.length ?? 14)));
      const cacheKey = `atr_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcATR(ctx.bars, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.bb': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(2, Math.round(Number(args[1] ?? named.length ?? 20)));
      const mult = Number(args[2] ?? named.mult ?? 2.0);
      if (srcInfo.isDerived && srcInfo.prefixArr) {
        const mid = calcCausalNullableSMA(srcInfo.prefixArr, len);
        const sd = calcCausalNullableStdev(srcInfo.prefixArr, len);
        if (mid == null || sd == null) return [null, null, null];
        return [mid, mid + sd * mult, mid - sd * mult];
      }
      const cacheKey = `bb_${srcInfo.key}_${len}_${mult}`;
      let res = ctx.taCache.get(cacheKey) as ReturnType<typeof calcBB> | undefined;
      if (!res) {
        res = calcBB(srcInfo.fullArr!, len, mult);
        ctx.taCache.set(cacheKey, res);
      }
      return [res.mid[i], res.up[i], res.dn[i]];
    }

    case 'ta.dc': {
      const len = Math.max(1, Math.round(Number(args[0] ?? named.length ?? 20)));
      const cacheKey = `dc_${len}`;
      let res = ctx.taCache.get(cacheKey) as ReturnType<typeof calcDonchian> | undefined;
      if (!res) {
        res = calcDonchian(ctx.bars, len);
        ctx.taCache.set(cacheKey, res);
      }
      return [res.upper[i], res.mid[i], res.lower[i]];
    }

    case 'ta.macd': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const fast = Math.max(1, Math.round(Number(args[1] ?? 12)));
      const slow = Math.max(1, Math.round(Number(args[2] ?? 26)));
      const signal = Math.max(1, Math.round(Number(args[3] ?? 9)));
      const cacheKey = `macd_${srcInfo.key}_${fast}_${slow}_${signal}`;
      let res = ctx.taCache.get(cacheKey) as ReturnType<typeof calcMACD> | undefined;
      if (!res) {
        const arr = srcInfo.fullArr ?? ctx.closes;
        if (fast === 12 && slow === 26 && signal === 9) {
          res = calcMACD(arr);
        } else {
          const eFast = calcEMA(arr, fast);
          const eSlow = calcEMA(arr, slow);
          const macd = arr.map((_, idx) =>
            eFast[idx] != null && eSlow[idx] != null ? eFast[idx]! - eSlow[idx]! : null
          );
          const sig = calcEMA(macd, signal);
          const hist = macd.map((m, idx) => (m != null && sig[idx] != null ? m - sig[idx]! : null));
          res = { macd, sig, hist };
        }
        ctx.taCache.set(cacheKey, res);
      }
      return [res.macd[i], res.sig[i], res.hist[i]];
    }

    case 'ta.supertrend': {
      const period = Math.max(1, Math.round(Number(args[0] ?? 10)));
      const factor = Number(args[1] ?? 3.0);
      const cacheKey = `st_${period}_${factor}`;
      let res = ctx.taCache.get(cacheKey) as ReturnType<typeof calcSupertrendSeries> | undefined;
      if (!res) {
        res = calcSupertrendSeries(ctx.bars, period, factor);
        ctx.taCache.set(cacheKey, res);
      }
      return [res.supertrend[i], res.direction[i]];
    }

    case 'ta.vwap': {
      const cacheKey = 'session_vwap';
      let res = ctx.taCache.get(cacheKey) as ReturnType<typeof calcSessionVWAP> | undefined;
      if (!res) {
        res = calcSessionVWAP(ctx.bars);
        ctx.taCache.set(cacheKey, res);
      }
      return res.vwap[i];
    }

    case 'ta.obv': {
      const cacheKey = 'obv';
      let series = ctx.taCache.get(cacheKey) as number[] | undefined;
      if (!series) {
        series = calcOBV(ctx.bars);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.cci': {
      const len = Math.max(1, Math.round(Number(args[0] ?? 20)));
      const cacheKey = `cci_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcCCI(ctx.bars, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.stoch': {
      const len = Math.max(1, Math.round(Number(args[0] ?? 14)));
      const cacheKey = `stoch_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcStoch(ctx.bars, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.mfi': {
      const len = Math.max(1, Math.round(Number(args[0] ?? 14)));
      const cacheKey = `mfi_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcMFI(ctx.bars, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.pivothigh': {
      const srcInfo = resolveTaSource(call.args[0], 'high', ctx.highs, ctx);
      const left = Math.max(1, Math.round(Number(args[1] ?? 5)));
      const right = Math.max(1, Math.round(Number(args[2] ?? 2)));
      const cacheKey = `pivothigh_${srcInfo.key}_${left}_${right}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcPivotHighSeries(srcInfo.fullArr ?? ctx.highs, left, right);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.pivotlow': {
      const srcInfo = resolveTaSource(call.args[0], 'low', ctx.lows, ctx);
      const left = Math.max(1, Math.round(Number(args[1] ?? 5)));
      const right = Math.max(1, Math.round(Number(args[2] ?? 2)));
      const cacheKey = `pivotlow_${srcInfo.key}_${left}_${right}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcPivotLowSeries(srcInfo.fullArr ?? ctx.lows, left, right);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.highest': {
      const srcInfo = resolveTaSource(call.args[0], 'high', ctx.highs, ctx);
      const len = Math.max(1, Math.round(Number(args[1] ?? 14)));
      if (srcInfo.isDerived && srcInfo.prefixArr) {
        return calcHighest(srcInfo.prefixArr, len)[i] ?? null;
      }
      const cacheKey = `highest_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcHighest(srcInfo.fullArr!, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.lowest': {
      const srcInfo = resolveTaSource(call.args[0], 'low', ctx.lows, ctx);
      const len = Math.max(1, Math.round(Number(args[1] ?? 14)));
      if (srcInfo.isDerived && srcInfo.prefixArr) {
        return calcLowest(srcInfo.prefixArr, len)[i] ?? null;
      }
      const cacheKey = `lowest_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcLowest(srcInfo.fullArr!, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.stdev': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(2, Math.round(Number(args[1] ?? 20)));
      if (srcInfo.isDerived && srcInfo.prefixArr) {
        return calcCausalNullableStdev(srcInfo.prefixArr, len);
      }
      const cacheKey = `stdev_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcStdev(srcInfo.fullArr!, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.linreg': {
      const srcInfo = resolveTaSource(call.args[0], 'close', ctx.closes, ctx);
      const len = Math.max(2, Math.round(Number(args[1] ?? 20)));
      if (srcInfo.isDerived && srcInfo.prefixArr) {
        return calcLinreg(srcInfo.prefixArr, len)[i] ?? null;
      }
      const cacheKey = `linreg_${srcInfo.key}_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcLinreg(srcInfo.fullArr!, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.crossover': {
      const s1 = typeof args[0] === 'number' && Number.isFinite(args[0]) ? args[0] : null;
      const s2 = typeof args[1] === 'number' && Number.isFinite(args[1]) ? args[1] : null;
      const key = `xover_${call.span.start.line}_${call.span.start.col}`;
      const prev = ctx.crossPrev.get(key);
      ctx.crossPrev.set(key, [s1, s2]);
      if (i === 0 || !prev || s1 == null || s2 == null || prev[0] == null || prev[1] == null) {
        return false;
      }
      return prev[0] <= prev[1] && s1 > s2;
    }

    case 'ta.crossunder': {
      const s1 = typeof args[0] === 'number' && Number.isFinite(args[0]) ? args[0] : null;
      const s2 = typeof args[1] === 'number' && Number.isFinite(args[1]) ? args[1] : null;
      const key = `xunder_${call.span.start.line}_${call.span.start.col}`;
      const prev = ctx.crossPrev.get(key);
      ctx.crossPrev.set(key, [s1, s2]);
      if (i === 0 || !prev || s1 == null || s2 == null || prev[0] == null || prev[1] == null) {
        return false;
      }
      return prev[0] >= prev[1] && s1 < s2;
    }
  }

  return null;
}

function getCalleeString(expr: ExprNode): string {
  if (expr.type === 'IdentifierExpr') return expr.name;
  if (expr.type === 'MemberExpr') {
    return `${getCalleeString(expr.object)}.${expr.property}`;
  }
  return '';
}
