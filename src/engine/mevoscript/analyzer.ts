/**
 * MEVO Script v1.0 — Static Semantic Analyzer & Repaint Auditor
 * 
 * Performs:
 * 1. Scope, type, and symbol resolution with "did you mean?" hints.
 * 2. Input definition extraction (input.int, input.float, input.bool, etc.).
 * 3. Plot, hline, and marker resource limits enforcement (MAX_PLOTS = 12).
 * 4. Recursion and circular call-graph detection for user-defined functions.
 * 5. Strict lookahead violation detection (negative historical offset [n] < 0).
 * 6. Repainting and causality audit scoring (CONFIRMED_CAUSAL vs REPAINT_RISK).
 */

import type {
  CallExprNode,
  ExprNode,
  FnDeclStmtNode,
  IndexExprNode,
  IndicatorDeclNode,
  MevoDiagnostic,
  MevoRepaintAudit,
  ProgramNode,
  ScriptHlineDef,
  ScriptInputDef,
  ScriptPlotDef,
  StmtNode,
} from './types.ts';

export const MAX_PLOTS = 12;
export const MAX_HLINES = 12;
export const MAX_MARKERS = 16;
export const MAX_LOOKBACK = 500;

export const BUILTIN_VARIABLES = new Set([
  'open',
  'high',
  'low',
  'close',
  'volume',
  'time',
  'hl2',
  'hlc3',
  'ohlc4',
  'bar_index',
  'taker_buy_vol',
  'taker_sell_vol',
  'bar_delta',
  'has_verified_delta',
]);

export const BUILTIN_NAMESPACES = new Set([
  'ta',
  'math',
  'color',
  'input',
  'plot',
  'hline',
  'shape',
  'location',
  'barstate',
  'syminfo',
]);

export const BUILTIN_STANDALONE_FUNCTIONS = new Set([
  'plot',
  'hline',
  'plotshape',
  'marker',
  'bgcolor',
  'na',
  'nz',
  'iff',
  'color',
]);

export class SemanticAnalyzer {
  private diagnostics: MevoDiagnostic[] = [];
  private inputs: ScriptInputDef[] = [];
  private plots: ScriptPlotDef[] = [];
  private hlines: ScriptHlineDef[] = [];
  private userFunctions = new Map<string, FnDeclStmtNode>();
  private declaredVariables = new Set<string>(BUILTIN_VARIABLES);
  private indicatorDecl: IndicatorDeclNode | null = null;

  // Repaint audit tracking
  private flags: string[] = [];
  private reasons: string[] = [];
  private developingBarObserved = false;
  private conditionalSeriesAccumulation = false;
  private maxPivotDelay = 0;
  private hasRepaintRisk = false;
  private readonly program: ProgramNode;

  constructor(program: ProgramNode) {
    this.program = program;
  }

  public analyze(): {
    inputs: ScriptInputDef[];
    plots: ScriptPlotDef[];
    hlines: ScriptHlineDef[];
    diagnostics: MevoDiagnostic[];
    repaintAudit: MevoRepaintAudit;
    indicatorName: string;
    overlay: boolean;
    shortTitle?: string;
  } {
    // 1. Version directive check
    if (!this.program.version || this.program.version !== '1.0' && this.program.version !== '1') {
      this.diagnostics.push({
        severity: 'warning',
        message: "Missing or non-standard version directive. Add '//@version=1' at the top of the script.",
        line: 1,
        col: 1,
        endLine: 1,
        endCol: 1,
        suggestion: '//@version=1',
      });
    }

    // 2. First pass: Collect all user function declarations
    for (const stmt of this.program.statements) {
      if (stmt.type === 'FnDeclStmt') {
        if (this.userFunctions.has(stmt.name)) {
          this.diagnostics.push({
            severity: 'error',
            message: `Duplicate function declaration '${stmt.name}'`,
            line: stmt.span.start.line,
            col: stmt.span.start.col,
            endLine: stmt.span.end.line,
            endCol: stmt.span.end.col,
          });
        }
        this.userFunctions.set(stmt.name, stmt);
      }
    }

    // 3. Detect recursive calls or cycles in user functions
    this.detectRecursion();

    // 4. Second pass: Process statements in order
    for (const stmt of this.program.statements) {
      this.analyzeStmt(stmt, false);
    }

    // 5. Check if indicator(...) was declared
    let indicatorName = 'Custom Indicator';
    let overlay = false;
    let shortTitle: string | undefined;

    if (this.indicatorDecl) {
      indicatorName = this.indicatorDecl.name;
      overlay = this.indicatorDecl.overlay;
      shortTitle = this.indicatorDecl.shortTitle;
    } else {
      this.diagnostics.push({
        severity: 'info',
        message: "No indicator(...) declaration found. Defaulting to sub-pane oscillator (overlay = false).",
        line: 1,
        col: 1,
        endLine: 1,
        endCol: 1,
        suggestion: 'indicator("My Indicator", overlay = false)',
      });
    }

    // 6. Enforce plot / hline limits
    if (this.plots.length > MAX_PLOTS) {
      this.diagnostics.push({
        severity: 'error',
        message: `Script exceeds maximum plot limit of ${MAX_PLOTS} (found ${this.plots.length}).`,
        line: 1,
        col: 1,
        endLine: 1,
        endCol: 1,
      });
    }

    if (this.hlines.length > MAX_HLINES) {
      this.diagnostics.push({
        severity: 'error',
        message: `Script exceeds maximum hline limit of ${MAX_HLINES} (found ${this.hlines.length}).`,
        line: 1,
        col: 1,
        endLine: 1,
        endCol: 1,
      });
    }

    // 7. Synthesize Repaint Audit Score
    const repaintAudit = this.synthesizeRepaintAudit();

    return {
      inputs: this.inputs,
      plots: this.plots,
      hlines: this.hlines,
      diagnostics: this.diagnostics,
      repaintAudit,
      indicatorName,
      overlay,
      shortTitle,
    };
  }

  // ============================================================
  // Statement Analysis
  // ============================================================

  private analyzeStmt(stmt: StmtNode, inConditional: boolean): void {
    switch (stmt.type) {
      case 'IndicatorDecl':
        if (this.indicatorDecl) {
          this.diagnostics.push({
            severity: 'error',
            message: "Multiple indicator(...) declarations are not allowed.",
            line: stmt.span.start.line,
            col: stmt.span.start.col,
            endLine: stmt.span.end.line,
            endCol: stmt.span.end.col,
          });
        }
        this.indicatorDecl = stmt;
        break;

      case 'VarDeclStmt':
        this.declaredVariables.add(stmt.name);
        this.analyzeExpr(stmt.init, inConditional);
        this.checkInputDeclaration(stmt.name, stmt.init);
        break;

      case 'AssignStmt':
        this.declaredVariables.add(stmt.name);
        this.analyzeExpr(stmt.value, inConditional);
        this.checkInputDeclaration(stmt.name, stmt.value);
        break;

      case 'ReassignStmt':
        if (!this.declaredVariables.has(stmt.name)) {
          this.diagnostics.push({
            severity: 'error',
            message: `Cannot reassign undefined variable '${stmt.name}'. Use 'var ${stmt.name} = ...' or '${stmt.name} = ...' to initialize it first.`,
            line: stmt.span.start.line,
            col: stmt.span.start.col,
            endLine: stmt.span.end.line,
            endCol: stmt.span.end.col,
          });
        }
        this.analyzeExpr(stmt.value, inConditional);
        break;

      case 'MultiAssignStmt':
        for (const n of stmt.names) {
          this.declaredVariables.add(n);
        }
        this.analyzeExpr(stmt.value, inConditional);
        break;

      case 'FnDeclStmt': {
        // Scoped parameter checking
        const prevScope = new Set(this.declaredVariables);
        for (const p of stmt.params) {
          this.declaredVariables.add(p);
        }
        for (const bodyStmt of stmt.body.statements) {
          this.analyzeStmt(bodyStmt, inConditional);
        }
        this.declaredVariables = prevScope;
        break;
      }

      case 'IfStmt':
        this.analyzeExpr(stmt.condition, inConditional);
        for (const s of stmt.consequent.statements) {
          this.analyzeStmt(s, true);
        }
        if (stmt.alternate) {
          if (stmt.alternate.type === 'BlockStmt') {
            for (const s of stmt.alternate.statements) {
              this.analyzeStmt(s, true);
            }
          } else {
            this.analyzeStmt(stmt.alternate, true);
          }
        }
        break;

      case 'ForStmt': {
        const prevForScope = new Set(this.declaredVariables);
        this.declaredVariables.add(stmt.iterator);
        this.analyzeExpr(stmt.from, inConditional);
        this.analyzeExpr(stmt.to, inConditional);
        if (stmt.step) this.analyzeExpr(stmt.step, inConditional);
        for (const s of stmt.body.statements) {
          this.analyzeStmt(s, inConditional);
        }
        this.declaredVariables = prevForScope;
        break;
      }

      case 'ReturnStmt':
        if (stmt.value) this.analyzeExpr(stmt.value, inConditional);
        break;

      case 'ExprStmt':
        this.analyzeExpr(stmt.expr, inConditional);
        this.checkPlotOrHline(stmt.expr);
        break;

      case 'BlockStmt':
        for (const s of stmt.statements) {
          this.analyzeStmt(s, inConditional);
        }
        break;
    }
  }

  // ============================================================
  // Expression Analysis & Repaint Checks
  // ============================================================

  private analyzeExpr(expr: ExprNode, inConditional: boolean): void {
    switch (expr.type) {
      case 'LiteralExpr':
        break;

      case 'IdentifierExpr':
        if (!this.declaredVariables.has(expr.name) && !this.userFunctions.has(expr.name)) {
          // Check namespace prefixes
          if (!BUILTIN_NAMESPACES.has(expr.name) && !BUILTIN_STANDALONE_FUNCTIONS.has(expr.name)) {
            const suggestion = this.findClosestIdentifier(expr.name);
            this.diagnostics.push({
              severity: 'error',
              message: `Unknown variable or function '${expr.name}'${suggestion ? `. Did you mean '${suggestion}'?` : ''}`,
              line: expr.span.start.line,
              col: expr.span.start.col,
              endLine: expr.span.end.line,
              endCol: expr.span.end.col,
              suggestion,
            });
          }
        }
        break;

      case 'MemberExpr':
        this.analyzeExpr(expr.object, inConditional);
        // Check for barstate.is_last or barstate.is_developing
        if (expr.object.type === 'IdentifierExpr' && expr.object.name === 'barstate') {
          if (expr.property === 'is_last' || expr.property === 'is_developing' || expr.property === 'is_realtime') {
            this.developingBarObserved = true;
            this.flags.push('USES_DEVELOPING_BAR');
            this.reasons.push(
              `Accessed 'barstate.${expr.property}'. Realtime bar state changes while the candle is forming.`
            );
          }
        }
        break;

      case 'IndexExpr':
        this.analyzeExpr(expr.target, inConditional);
        this.analyzeExpr(expr.offset, inConditional);
        this.checkLookaheadViolation(expr);
        break;

      case 'UnaryExpr':
        this.analyzeExpr(expr.argument, inConditional);
        break;

      case 'BinaryExpr':
        this.analyzeExpr(expr.left, inConditional);
        this.analyzeExpr(expr.right, inConditional);
        break;

      case 'TernaryExpr':
        this.analyzeExpr(expr.condition, inConditional);
        this.analyzeExpr(expr.consequent, true);
        this.analyzeExpr(expr.alternate, true);
        break;

      case 'CallExpr':
        this.analyzeCallExpr(expr, inConditional);
        break;

      case 'TupleExpr':
        for (const el of expr.elements) {
          this.analyzeExpr(el, inConditional);
        }
        break;
    }
  }

  private analyzeCallExpr(call: CallExprNode, inConditional: boolean): void {
    // Analyze callee & arguments
    this.analyzeExpr(call.callee, inConditional);
    for (const arg of call.args) {
      if (arg.type === 'NamedArg') {
        this.analyzeExpr(arg.value, inConditional);
      } else {
        this.analyzeExpr(arg, inConditional);
      }
    }

    // Check for ta.* called inside conditional branch
    const calleeStr = this.getCalleeString(call.callee);
    if (calleeStr.startsWith('ta.')) {
      if (inConditional) {
        this.conditionalSeriesAccumulation = true;
        this.flags.push('CONDITIONAL_SERIES_CALL');
        this.reasons.push(
          `Called '${calleeStr}' inside a conditional block. Series indicators may produce unexpected gaps when evaluated conditionally.`
        );
      }

      // Check for ta.pivothigh / ta.pivotlow
      if (calleeStr === 'ta.pivothigh' || calleeStr === 'ta.pivotlow') {
        this.auditPivotCall(call, calleeStr);
      }
    }
  }

  private auditPivotCall(call: CallExprNode, fnName: string): void {
    // Expected signature: ta.pivothigh(source, leftBars, rightBars)
    let rightBars = 0;
    if (call.args.length >= 3) {
      const rightArg = call.args[2];
      const targetVal = rightArg.type === 'NamedArg' ? rightArg.value : rightArg;
      if (targetVal.type === 'LiteralExpr' && typeof targetVal.value === 'number') {
        rightBars = targetVal.value;
      }
    } else {
      for (const a of call.args) {
        if (a.type === 'NamedArg' && (a.name === 'right' || a.name === 'rightBars')) {
          if (a.value.type === 'LiteralExpr' && typeof a.value.value === 'number') {
            rightBars = a.value.value;
          }
        }
      }
    }

    if (rightBars <= 0) {
      this.hasRepaintRisk = true;
      this.flags.push('ZERO_RIGHT_BAR_PIVOT');
      this.reasons.push(
        `'${fnName}' requires right-side bars >= 1 for causal confirmation. Zero right bars creates lookahead repainting.`
      );
    } else {
      this.maxPivotDelay = Math.max(this.maxPivotDelay, rightBars);
      this.flags.push(`CONFIRMED_PIVOT_DELAY_${rightBars}_BARS`);
      this.reasons.push(
        `'${fnName}' is causally delayed by ${rightBars} bars to guarantee zero future-lookahead.`
      );
    }
  }

  private checkLookaheadViolation(expr: IndexExprNode): void {
    if (expr.offset.type === 'UnaryExpr' && expr.offset.op === '-') {
      this.hasRepaintRisk = true;
      this.diagnostics.push({
        severity: 'error',
        message: "Negative historical lookback [-n] is prohibited. Accessing future bars is a strict lookahead violation.",
        line: expr.span.start.line,
        col: expr.span.start.col,
        endLine: expr.span.end.line,
        endCol: expr.span.end.col,
      });
    } else if (expr.offset.type === 'LiteralExpr' && typeof expr.offset.value === 'number') {
      if (expr.offset.value < 0) {
        this.hasRepaintRisk = true;
        this.diagnostics.push({
          severity: 'error',
          message: "Negative historical lookback [-n] is prohibited. Accessing future bars is a strict lookahead violation.",
          line: expr.span.start.line,
          col: expr.span.start.col,
          endLine: expr.span.end.line,
          endCol: expr.span.end.col,
        });
      } else if (expr.offset.value > MAX_LOOKBACK) {
        this.diagnostics.push({
          severity: 'warning',
          message: `Lookback offset [${expr.offset.value}] exceeds standard buffer window (${MAX_LOOKBACK} bars).`,
          line: expr.span.start.line,
          col: expr.span.start.col,
          endLine: expr.span.end.line,
          endCol: expr.span.end.col,
        });
      }
    }
  }

  // ============================================================
  // Input & Plot Extractors
  // ============================================================

  private checkInputDeclaration(varName: string, expr: ExprNode): void {
    if (expr.type !== 'CallExpr') return;
    const callee = this.getCalleeString(expr.callee);
    if (!callee.startsWith('input')) return;

    let type: ScriptInputDef['type'] = 'float';
    let defaultValue: number | string | boolean = 0;
    let name = varName;
    let min: number | undefined;
    let max: number | undefined;
    let step: number | undefined;
    let options: string[] | undefined;
    let tooltip: string | undefined;
    let group: string | undefined;

    switch (callee) {
      case 'input.int':
        type = 'int';
        defaultValue = 14;
        break;
      case 'input.float':
        type = 'float';
        defaultValue = 1.0;
        break;
      case 'input.bool':
        type = 'bool';
        defaultValue = true;
        break;
      case 'input.string':
        type = 'string';
        defaultValue = '';
        break;
      case 'input.source':
        type = 'source';
        defaultValue = 'close';
        break;
      case 'input.select':
        type = 'select';
        defaultValue = '';
        break;
      default:
        type = 'float';
        defaultValue = 0;
        break;
    }

    // Extract arguments
    let posIdx = 0;
    for (const arg of expr.args) {
      if (arg.type === 'NamedArg') {
        const k = arg.name;
        const v = arg.value;
        if (k === 'defval' || k === 'default' || k === 'val') {
          if (v.type === 'LiteralExpr' && v.value != null) defaultValue = v.value;
          else if (v.type === 'IdentifierExpr') defaultValue = v.name;
        } else if (k === 'title' || k === 'name') {
          if (v.type === 'LiteralExpr' && typeof v.value === 'string') name = v.value;
        } else if (k === 'min' || k === 'minval') {
          if (v.type === 'LiteralExpr' && typeof v.value === 'number') min = v.value;
        } else if (k === 'max' || k === 'maxval') {
          if (v.type === 'LiteralExpr' && typeof v.value === 'number') max = v.value;
        } else if (k === 'step') {
          if (v.type === 'LiteralExpr' && typeof v.value === 'number') step = v.value;
        } else if (k === 'tooltip') {
          if (v.type === 'LiteralExpr' && typeof v.value === 'string') tooltip = v.value;
        } else if (k === 'group') {
          if (v.type === 'LiteralExpr' && typeof v.value === 'string') group = v.value;
        } else if (k === 'options') {
          if (v.type === 'TupleExpr') {
            options = v.elements
              .map((el) => (el.type === 'LiteralExpr' ? String(el.value) : ''))
              .filter(Boolean);
          }
        }
      } else {
        // Positional args: defval, title, min, max
        if (posIdx === 0) {
          if (arg.type === 'LiteralExpr' && arg.value != null) defaultValue = arg.value;
          else if (arg.type === 'IdentifierExpr') defaultValue = arg.name;
        } else if (posIdx === 1) {
          if (arg.type === 'LiteralExpr' && typeof arg.value === 'string') name = arg.value;
        }
        posIdx++;
      }
    }

    this.inputs.push({
      id: varName,
      name,
      type,
      defaultValue,
      min,
      max,
      step,
      options,
      tooltip,
      group,
    });
  }

  private checkPlotOrHline(expr: ExprNode): void {
    if (expr.type !== 'CallExpr') return;
    const callee = this.getCalleeString(expr.callee);

    if (callee === 'plot') {
      let title = `Plot ${this.plots.length + 1}`;
      let color = '#2563EB';
      let style: ScriptPlotDef['style'] = 'line';
      let lineWidth = 1.4;

      let posIdx = 0;
      for (const arg of expr.args) {
        if (arg.type === 'NamedArg') {
          if (arg.name === 'title' && arg.value.type === 'LiteralExpr' && typeof arg.value.value === 'string') {
            title = arg.value.value;
          } else if (arg.name === 'color') {
            color = this.extractColorString(arg.value);
          } else if (arg.name === 'linewidth' || arg.name === 'width') {
            if (arg.value.type === 'LiteralExpr' && typeof arg.value.value === 'number') {
              lineWidth = arg.value.value;
            }
          } else if (arg.name === 'style') {
            style = this.extractPlotStyle(arg.value);
          }
        } else {
          if (posIdx === 1 && arg.type === 'LiteralExpr' && typeof arg.value === 'string') {
            title = arg.value;
          }
          posIdx++;
        }
      }

      this.plots.push({
        id: `plot_${this.plots.length}`,
        title,
        color,
        style,
        lineWidth,
        overlay: Boolean(this.indicatorDecl?.overlay),
        display: true,
      });
    } else if (callee === 'hline') {
      let price = 0;
      let title = `Level ${this.hlines.length + 1}`;
      let color = '#78909C';
      let linestyle: ScriptHlineDef['linestyle'] = 'dashed';
      let lineWidth = 1;

      let posIdx = 0;
      for (const arg of expr.args) {
        if (arg.type === 'NamedArg') {
          if (arg.name === 'price' && arg.value.type === 'LiteralExpr' && typeof arg.value.value === 'number') {
            price = arg.value.value;
          } else if (arg.name === 'title' && arg.value.type === 'LiteralExpr' && typeof arg.value.value === 'string') {
            title = arg.value.value;
          } else if (arg.name === 'color') {
            color = this.extractColorString(arg.value);
          } else if (arg.name === 'linestyle') {
            const ls = this.getCalleeString(arg.value);
            if (ls.includes('solid')) linestyle = 'solid';
            else if (ls.includes('dotted')) linestyle = 'dotted';
          }
        } else {
          if (posIdx === 0 && arg.type === 'LiteralExpr' && typeof arg.value === 'number') {
            price = arg.value;
          } else if (posIdx === 1 && arg.type === 'LiteralExpr' && typeof arg.value === 'string') {
            title = arg.value;
          }
          posIdx++;
        }
      }

      this.hlines.push({
        id: `hline_${this.hlines.length}`,
        price,
        title,
        color,
        linestyle,
        lineWidth,
      });
    }
  }

  private extractColorString(expr: ExprNode): string {
    if (expr.type === 'LiteralExpr' && typeof expr.value === 'string') {
      return expr.value;
    }
    const str = this.getCalleeString(expr);
    if (str === 'color.teal' || str === 'color.green') return '#2EC4B6';
    if (str === 'color.red') return '#E05A5A';
    if (str === 'color.blue') return '#2563EB';
    if (str === 'color.orange' || str === 'color.yellow') return '#F59E0B';
    if (str === 'color.purple') return '#8B5CF6';
    if (str === 'color.gray') return '#78909C';
    if (str === 'color.white') return '#FFFFFF';
    return '#2563EB';
  }

  private extractPlotStyle(expr: ExprNode): ScriptPlotDef['style'] {
    const s = this.getCalleeString(expr);
    if (s.includes('stepline')) return 'stepline';
    if (s.includes('histogram')) return 'histogram';
    if (s.includes('columns')) return 'columns';
    if (s.includes('circles')) return 'circles';
    return 'line';
  }

  // ============================================================
  // Recursion & Call Graph Validation
  // ============================================================

  private detectRecursion(): void {
    const callGraph = new Map<string, Set<string>>();

    for (const [name, fn] of this.userFunctions.entries()) {
      const calls = new Set<string>();
      this.collectCalls(fn.body, calls);
      callGraph.set(name, calls);
    }

    const visited = new Set<string>();
    const recStack = new Set<string>();

    const checkCycles = (u: string) => {
      visited.add(u);
      recStack.add(u);

      const neighbors = callGraph.get(u);
      if (neighbors) {
        for (const v of neighbors) {
          if (!visited.has(v)) {
            checkCycles(v);
          } else if (recStack.has(v)) {
            const fnNode = this.userFunctions.get(u);
            const line = fnNode ? fnNode.span.start.line : 1;
            const col = fnNode ? fnNode.span.start.col : 1;
            this.diagnostics.push({
              severity: 'error',
              message: `Recursion detected: function '${u}' calls '${v}' in a recursive loop. Recursion is prohibited in MEVO Script.`,
              line,
              col,
              endLine: line,
              endCol: col,
            });
          }
        }
      }
      recStack.delete(u);
    };

    for (const name of this.userFunctions.keys()) {
      if (!visited.has(name)) {
        checkCycles(name);
      }
    }
  }

  private collectCalls(stmt: StmtNode, calls: Set<string>): void {
    const visitExpr = (expr: ExprNode) => {
      if (expr.type === 'CallExpr') {
        if (expr.callee.type === 'IdentifierExpr' && this.userFunctions.has(expr.callee.name)) {
          calls.add(expr.callee.name);
        }
        for (const a of expr.args) {
          visitExpr(a.type === 'NamedArg' ? a.value : a);
        }
      } else if (expr.type === 'BinaryExpr') {
        visitExpr(expr.left);
        visitExpr(expr.right);
      } else if (expr.type === 'UnaryExpr') {
        visitExpr(expr.argument);
      } else if (expr.type === 'TernaryExpr') {
        visitExpr(expr.condition);
        visitExpr(expr.consequent);
        visitExpr(expr.alternate);
      } else if (expr.type === 'IndexExpr') {
        visitExpr(expr.target);
        visitExpr(expr.offset);
      } else if (expr.type === 'MemberExpr') {
        visitExpr(expr.object);
      }
    };

    if (stmt.type === 'BlockStmt') {
      for (const s of stmt.statements) this.collectCalls(s, calls);
    } else if (stmt.type === 'AssignStmt' || stmt.type === 'VarDeclStmt' || stmt.type === 'ReassignStmt') {
      visitExpr('init' in stmt ? stmt.init : stmt.value);
    } else if (stmt.type === 'ExprStmt') {
      visitExpr(stmt.expr);
    } else if (stmt.type === 'IfStmt') {
      visitExpr(stmt.condition);
      this.collectCalls(stmt.consequent, calls);
      if (stmt.alternate) this.collectCalls(stmt.alternate, calls);
    } else if (stmt.type === 'ForStmt') {
      visitExpr(stmt.from);
      visitExpr(stmt.to);
      this.collectCalls(stmt.body, calls);
    } else if (stmt.type === 'ReturnStmt' && stmt.value) {
      visitExpr(stmt.value);
    }
  }

  // ============================================================
  // Repaint Scoring
  // ============================================================

  private synthesizeRepaintAudit(): MevoRepaintAudit {
    if (this.hasRepaintRisk) {
      return {
        rating: 'REPAINT_RISK',
        score: 30,
        flags: this.flags,
        reasons: this.reasons,
        delayedBars: this.maxPivotDelay,
        developingBarObserved: this.developingBarObserved,
        conditionalSeriesAccumulation: this.conditionalSeriesAccumulation,
        summary: 'High repainting risk: relies on unconfirmed future bars or zero-delayed pivots.',
      };
    }

    if (this.maxPivotDelay > 0) {
      return {
        rating: 'DELAYED_CONFIRMATION',
        score: 80,
        flags: this.flags,
        reasons: this.reasons,
        delayedBars: this.maxPivotDelay,
        developingBarObserved: this.developingBarObserved,
        conditionalSeriesAccumulation: this.conditionalSeriesAccumulation,
        summary: `Causal delayed confirmation: pivots lock after ${this.maxPivotDelay} completed bars without retroactively repainting past bars.`,
      };
    }

    if (this.developingBarObserved) {
      return {
        rating: 'DEVELOPING_CURRENT_BAR',
        score: 88,
        flags: this.flags,
        reasons: this.reasons,
        developingBarObserved: true,
        conditionalSeriesAccumulation: this.conditionalSeriesAccumulation,
        summary: 'Developing bar behavior: historical bars are deterministic and locked; active bar values update until close.',
      };
    }

    return {
      rating: 'CONFIRMED_CAUSAL',
      score: 100,
      flags: this.flags.length ? this.flags : ['STRICT_CAUSAL_TIME_SERIES'],
      reasons: this.reasons.length ? this.reasons : ['All operations are strictly causal and forward-accumulated.'],
      developingBarObserved: false,
      conditionalSeriesAccumulation: this.conditionalSeriesAccumulation,
      summary: 'Strictly causal and non-repainting. Fully confirmed on bar close with zero lookahead bias.',
    };
  }

  private getCalleeString(expr: ExprNode): string {
    if (expr.type === 'IdentifierExpr') return expr.name;
    if (expr.type === 'MemberExpr') {
      return `${this.getCalleeString(expr.object)}.${expr.property}`;
    }
    return '';
  }

  private findClosestIdentifier(query: string): string | undefined {
    let closest: string | undefined;
    let minDistance = 3;

    const pool = [
      ...Array.from(this.declaredVariables),
      ...Array.from(BUILTIN_VARIABLES),
      'plot',
      'hline',
      'plotshape',
      'ta.sma',
      'ta.ema',
      'ta.wma',
      'ta.hma',
      'ta.kama',
      'ta.rsi',
      'ta.atr',
      'ta.bb',
      'ta.dc',
      'ta.macd',
      'ta.obv',
      'ta.cci',
      'ta.stoch',
      'ta.mfi',
      'ta.vwap',
      'ta.supertrend',
      'math.abs',
      'math.max',
      'math.min',
      'math.round',
      'color.teal',
      'color.red',
      'color.blue',
      'color.green',
    ];

    for (const candidate of pool) {
      const dist = this.levenshtein(query, candidate);
      if (dist < minDistance) {
        minDistance = dist;
        closest = candidate;
      }
    }
    return closest;
  }

  private levenshtein(a: string, b: string): number {
    const m = a.length;
    const n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    return dp[m][n];
  }
}
