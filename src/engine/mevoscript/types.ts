/**
 * MEVO Script v1.0 — Custom Indicator Scripting Specification & AST Types
 * 
 * Formal language definition for deterministic, sandboxed financial indicator execution.
 * Does not use JavaScript eval or new Function.
 */

export const MEVO_SCRIPT_VERSION = '1.0';
export const MEVO_SCRIPT_DIRECTIVE = '//@version=1';

export type TokenType =
  // Keywords
  | 'KW_INDICATOR'
  | 'KW_VAR'
  | 'KW_CONST'
  | 'KW_IF'
  | 'KW_ELSE'
  | 'KW_FOR'
  | 'KW_TO'
  | 'KW_BY'
  | 'KW_RETURN'
  | 'KW_FN'
  | 'KW_AND'
  | 'KW_OR'
  | 'KW_NOT'
  | 'KW_TRUE'
  | 'KW_FALSE'
  | 'KW_NA'
  // Literals
  | 'LIT_NUMBER'
  | 'LIT_STRING'
  | 'LIT_COLOR'
  // Identifiers & members
  | 'IDENTIFIER'
  | 'DIRECTIVE' // //@version=1
  // Operators
  | 'OP_ASSIGN' // =
  | 'OP_REASSIGN' // :=
  | 'OP_EQ' // ==
  | 'OP_NEQ' // !=
  | 'OP_LT' // <
  | 'OP_LTE' // <=
  | 'OP_GT' // >
  | 'OP_GTE' // >=
  | 'OP_PLUS' // +
  | 'OP_MINUS' // -
  | 'OP_MUL' // *
  | 'OP_DIV' // /
  | 'OP_MOD' // %
  | 'OP_QUESTION' // ?
  | 'OP_COLON' // :
  | 'OP_NOT' // !
  | 'OP_AND' // &&
  | 'OP_OR' // ||
  // Delimiters
  | 'LPAREN' // (
  | 'RPAREN' // )
  | 'LBRACKET' // [
  | 'RBRACKET' // ]
  | 'LBRACE' // {
  | 'RBRACE' // }
  | 'COMMA' // ,
  | 'DOT' // .
  | 'SEMICOLON' // ;
  | 'NEWLINE'
  | 'EOF';

export interface SourceLocation {
  line: number;
  col: number;
  offset: number;
}

export interface SourceSpan {
  start: SourceLocation;
  end: SourceLocation;
}

export interface Token {
  type: TokenType;
  value: string | number | boolean | null;
  raw: string;
  start: SourceLocation;
  end: SourceLocation;
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface MevoDiagnostic {
  severity: DiagnosticSeverity;
  message: string;
  line: number;
  col: number;
  endLine: number;
  endCol: number;
  code?: string;
  suggestion?: string;
}

export type RepaintRating =
  | 'CONFIRMED_CAUSAL'
  | 'DEVELOPING_CURRENT_BAR'
  | 'DELAYED_CONFIRMATION'
  | 'REPAINT_RISK';

export interface MevoRepaintAudit {
  rating: RepaintRating;
  score: number; // 0 (severe repaint risk) to 100 (strictly confirmed causal)
  flags: string[];
  reasons: string[];
  delayedBars?: number;
  developingBarObserved: boolean;
  conditionalSeriesAccumulation: boolean;
  summary: string;
}

// ============================================================
// AST Node Interfaces
// ============================================================

export type ASTNodeType =
  | 'Program'
  | 'IndicatorDecl'
  | 'VarDeclStmt'
  | 'AssignStmt'
  | 'ReassignStmt'
  | 'MultiAssignStmt'
  | 'FnDeclStmt'
  | 'IfStmt'
  | 'ForStmt'
  | 'ReturnStmt'
  | 'ExprStmt'
  | 'BlockStmt'
  | 'LiteralExpr'
  | 'IdentifierExpr'
  | 'MemberExpr'
  | 'IndexExpr'
  | 'UnaryExpr'
  | 'BinaryExpr'
  | 'TernaryExpr'
  | 'CallExpr'
  | 'TupleExpr'
  | 'NamedArg';

export interface BaseNode {
  type: ASTNodeType;
  span: SourceSpan;
}

export interface ProgramNode extends BaseNode {
  type: 'Program';
  version: string;
  statements: StmtNode[];
}

export type StmtNode =
  | IndicatorDeclNode
  | VarDeclStmtNode
  | AssignStmtNode
  | ReassignStmtNode
  | MultiAssignStmtNode
  | FnDeclStmtNode
  | IfStmtNode
  | ForStmtNode
  | ReturnStmtNode
  | ExprStmtNode
  | BlockStmtNode;

export interface IndicatorDeclNode extends BaseNode {
  type: 'IndicatorDecl';
  name: string;
  overlay: boolean;
  shortTitle?: string;
  precision?: number;
}

export interface VarDeclStmtNode extends BaseNode {
  type: 'VarDeclStmt';
  isPersistent: boolean; // `var x = ...` persists across bar iterations
  name: string;
  init: ExprNode;
}

export interface AssignStmtNode extends BaseNode {
  type: 'AssignStmt';
  name: string;
  value: ExprNode;
}

export interface ReassignStmtNode extends BaseNode {
  type: 'ReassignStmt';
  name: string;
  value: ExprNode;
}

export interface MultiAssignStmtNode extends BaseNode {
  type: 'MultiAssignStmt';
  names: string[];
  value: ExprNode;
}

export interface FnDeclStmtNode extends BaseNode {
  type: 'FnDeclStmt';
  name: string;
  params: string[];
  body: BlockStmtNode;
}

export interface IfStmtNode extends BaseNode {
  type: 'IfStmt';
  condition: ExprNode;
  consequent: BlockStmtNode;
  alternate?: BlockStmtNode | IfStmtNode;
}

export interface ForStmtNode extends BaseNode {
  type: 'ForStmt';
  iterator: string;
  from: ExprNode;
  to: ExprNode;
  step?: ExprNode;
  body: BlockStmtNode;
}

export interface ReturnStmtNode extends BaseNode {
  type: 'ReturnStmt';
  value?: ExprNode;
}

export interface ExprStmtNode extends BaseNode {
  type: 'ExprStmt';
  expr: ExprNode;
}

export interface BlockStmtNode extends BaseNode {
  type: 'BlockStmt';
  statements: StmtNode[];
}

// Expressions
export type ExprNode =
  | LiteralExprNode
  | IdentifierExprNode
  | MemberExprNode
  | IndexExprNode
  | UnaryExprNode
  | BinaryExprNode
  | TernaryExprNode
  | CallExprNode
  | TupleExprNode;

export interface LiteralExprNode extends BaseNode {
  type: 'LiteralExpr';
  rawType: 'number' | 'string' | 'boolean' | 'na';
  value: number | string | boolean | null;
}

export interface IdentifierExprNode extends BaseNode {
  type: 'IdentifierExpr';
  name: string;
}

export interface MemberExprNode extends BaseNode {
  type: 'MemberExpr';
  object: ExprNode;
  property: string;
}

export interface IndexExprNode extends BaseNode {
  type: 'IndexExpr';
  target: ExprNode;
  offset: ExprNode; // Historical offset [n], n >= 0
}

export interface UnaryExprNode extends BaseNode {
  type: 'UnaryExpr';
  op: '-' | '!' | 'not';
  argument: ExprNode;
}

export interface BinaryExprNode extends BaseNode {
  type: 'BinaryExpr';
  op:
    | '+'
    | '-'
    | '*'
    | '/'
    | '%'
    | '=='
    | '!='
    | '<'
    | '<='
    | '>'
    | '>='
    | 'and'
    | 'or';
  left: ExprNode;
  right: ExprNode;
}

export interface TernaryExprNode extends BaseNode {
  type: 'TernaryExpr';
  condition: ExprNode;
  consequent: ExprNode;
  alternate: ExprNode;
}

export interface NamedArgNode extends BaseNode {
  type: 'NamedArg';
  name: string;
  value: ExprNode;
}

export type CallArgument = ExprNode | NamedArgNode;

export interface CallExprNode extends BaseNode {
  type: 'CallExpr';
  callee: ExprNode;
  args: CallArgument[];
}

export interface TupleExprNode extends BaseNode {
  type: 'TupleExpr';
  elements: ExprNode[];
}

// ============================================================
// Parameter, Plot, and Execution Types
// ============================================================

export type ScriptInputType = 'int' | 'float' | 'bool' | 'string' | 'source' | 'select';

export interface ScriptInputDef {
  id: string;
  name: string;
  type: ScriptInputType;
  defaultValue: number | string | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  tooltip?: string;
  group?: string;
}

export type PlotStyle = 'line' | 'stepline' | 'histogram' | 'columns' | 'circles';

export interface ScriptPlotDef {
  id: string;
  title: string;
  color: string;
  style: PlotStyle;
  lineWidth: number;
  overlay: boolean;
  display: boolean;
}

export interface ScriptHlineDef {
  id: string;
  price: number;
  title: string;
  color: string;
  linestyle: 'solid' | 'dashed' | 'dotted';
  lineWidth: number;
}

export type MarkerShape =
  | 'circle'
  | 'square'
  | 'triangle_up'
  | 'triangle_down'
  | 'cross'
  | 'arrow_up'
  | 'arrow_down'
  | 'diamond';

export type MarkerPosition = 'abovebar' | 'belowbar' | 'top' | 'bottom' | 'absolute';

export interface ScriptMarkerDef {
  barIndex: number;
  time: number;
  price: number;
  text?: string;
  shape: MarkerShape;
  color: string;
  position: MarkerPosition;
  size?: 'small' | 'normal' | 'large';
}

export interface ScriptPlotOutput {
  id: string;
  title: string;
  color: string;
  style: PlotStyle;
  lineWidth: number;
  overlay: boolean;
  values: (number | null)[];
  colors?: (string | null)[]; // Optional per-bar dynamic color
}

export interface ScriptExecutionTelemetry {
  executionMs: number;
  stepsExecuted: number;
  barCount: number;
  maxMemoryNodes: number;
}

export interface ScriptExecutionResult {
  success: boolean;
  executionMs: number;
  stepsExecuted: number;
  barCount: number;
  plots: ScriptPlotOutput[];
  hlines: ScriptHlineDef[];
  markers: ScriptMarkerDef[];
  diagnostics: MevoDiagnostic[];
  repaintAudit: MevoRepaintAudit;
  indicatorMeta: {
    name: string;
    overlay: boolean;
    shortTitle?: string;
  };
}

export interface CompiledScript {
  source: string;
  version: string;
  ast: ProgramNode | null;
  inputs: ScriptInputDef[];
  plots: ScriptPlotDef[];
  hlines: ScriptHlineDef[];
  diagnostics: MevoDiagnostic[];
  repaintAudit: MevoRepaintAudit;
  isValid: boolean;
  overlay: boolean;
  name: string;
  shortTitle?: string;
  hash: string;
}

export interface SavedScriptRecord {
  id: string;
  name: string;
  description: string;
  category: string;
  folder?: string;
  version: number;
  langVersion: string;
  source: string;
  inputs: Record<string, number | string | boolean>;
  isFavorite?: boolean;
  isStarter?: boolean;
  overlay: boolean;
  createdAt: string;
  updatedAt: string;
  history?: Array<{
    version: number;
    source: string;
    updatedAt: string;
    note?: string;
  }>;
}

export interface ScriptDocEntry {
  name: string;
  category: 'ta' | 'math' | 'builtins' | 'color' | 'input' | 'plot' | 'barstate' | 'syminfo';
  signature: string;
  description: string;
  returnType: string;
  parameters: Array<{ name: string; type: string; description: string; optional?: boolean }>;
  example: string;
  causalityNote?: string;
}
