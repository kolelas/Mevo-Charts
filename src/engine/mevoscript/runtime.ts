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
import { SemanticAnalyzer } from './analyzer';
import { Lexer } from './lexer';
import { Parser } from './parser';
import {
  calcLinreg,
  calcLowest,
  calcPivotHighSeries,
  calcPivotLowSeries,
  calcRMA,
  calcStdev,
  calcSupertrendSeries,
  calcTrueRange,
  calcVWMA,
  colorWithAlpha,
  MEVO_COLORS,
} from './stdlib';
import type {
  CallArgument,
  CallExprNode,
  CompiledScript,
  ExprNode,
  IndexExprNode,
  LiteralExprNode,
  MemberExprNode,
  MevoDiagnostic,
  NamedArgNode,
  PlotStyle,
  ProgramNode,
  ScriptExecutionResult,
  ScriptHlineDef,
  ScriptInputDef,
  ScriptMarkerDef,
  ScriptPlotDef,
  ScriptPlotOutput,
  StmtNode,
} from './types';

export const MAX_STEPS = 400_000;
export const MAX_LOOP_ITERS = 200;
export const MAX_LOOKBACK = 500;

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
  const customFunctions = new Map<string, { params: string[]; body: StmtNode }>();

  // Register user functions
  for (const s of compiled.ast.statements) {
    if (s.type === 'FnDeclStmt') {
      customFunctions.set(s.name, { params: s.params, body: s.body });
    }
  }

  // Precomputed TA call cache (memoizes series by call key)
  const taCache = new Map<string, unknown>();

  let stepCount = 0;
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

      // Plot & Marker helper objects
      let plotCounter = 0;

      // Interpreter Context for this bar
      const ctx = {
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
        taCache,
        step: () => {
          stepCount++;
          if (stepCount > MAX_STEPS) {
            throw new ExecutionTimeoutError(
              `Script exceeded step budget of ${MAX_STEPS} operations. Possible infinite loop or excessive calculation complexity.`
            );
          }
        },
        getHistory: (target: unknown, offset: number): unknown => {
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
  taCache: Map<string, unknown>;
  step: () => void;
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
        if (isFirstBar) {
          const initVal = evaluateExpression(stmt.init, scope, ctx, fns);
          scope.set(stmt.name, initVal);
        }
      } else {
        const val = evaluateExpression(stmt.init, scope, ctx, fns);
        scope.set(stmt.name, val);
      }
      return null;

    case 'AssignStmt':
      const assignVal = evaluateExpression(stmt.value, scope, ctx, fns);
      scope.set(stmt.name, assignVal);
      return null;

    case 'ReassignStmt':
      const reassignVal = evaluateExpression(stmt.value, scope, ctx, fns);
      scope.set(stmt.name, reassignVal);
      return null;

    case 'MultiAssignStmt':
      const tupleVal = evaluateExpression(stmt.value, scope, ctx, fns);
      if (Array.isArray(tupleVal)) {
        for (let i = 0; i < stmt.names.length; i++) {
          scope.set(stmt.names[i], tupleVal[i] ?? null);
        }
      }
      return null;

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
      const obj = evaluateExpression(expr.object, scope, ctx, fns) as Record<string, unknown> | null;
      if (obj && typeof obj === 'object') {
        return obj[expr.property];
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

  // Evaluate positional & named arguments
  const evaluatedArgs: unknown[] = [];
  const namedArgs: Record<string, unknown> = {};

  for (const arg of call.args) {
    if (arg.type === 'NamedArg') {
      namedArgs[arg.name] = evaluateExpression(arg.value, scope, ctx, fns);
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
    ctx.recordMarker(cond, text, 'triangle_up', color, 'belowbar');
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
    return executeStatement(userFn.body, fnScope, ctx, fns, false);
  }

  return null;
}

/**
 * High-performance vector cached TA function evaluator.
 * Memoizes series results by full array signature so that calling ta.sma(close, 20)
 * evaluates in O(n) once across all bars rather than O(n^2).
 */
function evaluateTaFunction(
  name: string,
  _call: CallExprNode,
  args: unknown[],
  named: Record<string, unknown>,
  ctx: RuntimeContext
): unknown {
  const i = ctx.barIdx;

  switch (name) {
    case 'ta.sma': {
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 14)));
      const cacheKey = `sma_${len}_${src === ctx.closes ? 'c' : 'other'}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcSMA(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.ema': {
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 20)));
      const cacheKey = `ema_${len}_${src === ctx.closes ? 'c' : 'other'}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcEMA(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.wma': {
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 21)));
      const cacheKey = `wma_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcWMA(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.hma': {
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(2, Math.round(Number(args[1] ?? named.length ?? 16)));
      const cacheKey = `hma_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcHMA(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.kama': {
      const src = getSeriesArg(args[0], ctx.closes);
      const er = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 10)));
      const fast = Math.max(1, Math.round(Number(args[2] ?? 2)));
      const slow = Math.max(1, Math.round(Number(args[3] ?? 30)));
      const cacheKey = `kama_${er}_${fast}_${slow}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcKAMA(src, er, fast, slow);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.rma': {
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 14)));
      const cacheKey = `rma_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcRMA(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.vwma': {
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 20)));
      const cacheKey = `vwma_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcVWMA(src, ctx.volumes, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.rsi': {
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(1, Math.round(Number(args[1] ?? named.length ?? 14)));
      const cacheKey = `rsi_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcRSI(src, len);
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
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(2, Math.round(Number(args[1] ?? named.length ?? 20)));
      const mult = Number(args[2] ?? named.mult ?? 2.0);
      const cacheKey = `bb_${len}_${mult}`;
      let res = ctx.taCache.get(cacheKey) as ReturnType<typeof calcBB> | undefined;
      if (!res) {
        res = calcBB(src, len, mult);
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
      const src = getSeriesArg(args[0], ctx.closes);
      const fast = Math.max(1, Math.round(Number(args[1] ?? 12)));
      const slow = Math.max(1, Math.round(Number(args[2] ?? 26)));
      const signal = Math.max(1, Math.round(Number(args[3] ?? 9)));
      const cacheKey = `macd_${fast}_${slow}_${signal}`;
      let res = ctx.taCache.get(cacheKey) as ReturnType<typeof calcMACD> | undefined;
      if (!res) {
        res = calcMACD(src);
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
      const src = getSeriesArg(args[0], ctx.highs);
      const left = Math.max(1, Math.round(Number(args[1] ?? 5)));
      const right = Math.max(1, Math.round(Number(args[2] ?? 2)));
      const cacheKey = `pivothigh_${left}_${right}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcPivotHighSeries(src, left, right);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.pivotlow': {
      const src = getSeriesArg(args[0], ctx.lows);
      const left = Math.max(1, Math.round(Number(args[1] ?? 5)));
      const right = Math.max(1, Math.round(Number(args[2] ?? 2)));
      const cacheKey = `pivotlow_${left}_${right}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcPivotLowSeries(src, left, right);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.highest': {
      const src = getSeriesArg(args[0], ctx.highs);
      const len = Math.max(1, Math.round(Number(args[1] ?? 14)));
      const cacheKey = `highest_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcHighest(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.lowest': {
      const src = getSeriesArg(args[0], ctx.lows);
      const len = Math.max(1, Math.round(Number(args[1] ?? 14)));
      const cacheKey = `lowest_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcLowest(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.stdev': {
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(2, Math.round(Number(args[1] ?? 20)));
      const cacheKey = `stdev_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcStdev(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.linreg': {
      const src = getSeriesArg(args[0], ctx.closes);
      const len = Math.max(2, Math.round(Number(args[1] ?? 20)));
      const cacheKey = `linreg_${len}`;
      let series = ctx.taCache.get(cacheKey) as (number | null)[] | undefined;
      if (!series) {
        series = calcLinreg(src, len);
        ctx.taCache.set(cacheKey, series);
      }
      return series[i];
    }

    case 'ta.crossover': {
      const s1 = args[0] as number | null;
      const s2 = args[1] as number | null;
      if (i === 0 || s1 == null || s2 == null) return false;
      const s1Prev = ctx.getHistory(args[0], 1) as number | null;
      const s2Prev = ctx.getHistory(args[1], 1) as number | null;
      if (s1Prev == null || s2Prev == null) return false;
      return s1Prev <= s2Prev && s1 > s2;
    }

    case 'ta.crossunder': {
      const s1 = args[0] as number | null;
      const s2 = args[1] as number | null;
      if (i === 0 || s1 == null || s2 == null) return false;
      const s1Prev = ctx.getHistory(args[0], 1) as number | null;
      const s2Prev = ctx.getHistory(args[1], 1) as number | null;
      if (s1Prev == null || s2Prev == null) return false;
      return s1Prev >= s2Prev && s1 < s2;
    }
  }

  return null;
}

function getSeriesArg(val: unknown, fallback: number[]): number[] {
  if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'number') {
    return val as number[];
  }
  return fallback;
}

function getCalleeString(expr: ExprNode): string {
  if (expr.type === 'IdentifierExpr') return expr.name;
  if (expr.type === 'MemberExpr') {
    return `${getCalleeString(expr.object)}.${expr.property}`;
  }
  return '';
}
