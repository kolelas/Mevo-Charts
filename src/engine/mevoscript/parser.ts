/**
 * MEVO Script v1.0 — Recursive Descent Parser
 * 
 * Generates an Abstract Syntax Tree (AST) from tokens with precise coordinates.
 * Enforces a strict AST node budget (MAX_AST_NODES = 1200) to protect browser resources.
 */

import type {
  AssignStmtNode,
  BlockStmtNode,
  CallArgument,
  CallExprNode,
  ExprNode,
  FnDeclStmtNode,
  ForStmtNode,
  IdentifierExprNode,
  IfStmtNode,
  IndexExprNode,
  IndicatorDeclNode,
  LiteralExprNode,
  MemberExprNode,
  MevoDiagnostic,
  MultiAssignStmtNode,
  NamedArgNode,
  ProgramNode,
  ReassignStmtNode,
  ReturnStmtNode,
  SourceLocation,
  SourceSpan,
  StmtNode,
  Token,
  TokenType,
  TupleExprNode,
  UnaryExprNode,
  VarDeclStmtNode,
} from './types';

export const MAX_AST_NODES = 1200;

export class Parser {
  private current = 0;
  private nodeCount = 0;
  private readonly diagnostics: MevoDiagnostic[] = [];

  constructor(private readonly tokens: Token[]) {}

  public parse(): { program: ProgramNode; diagnostics: MevoDiagnostic[] } {
    this.skipNewlines();

    const startLoc = this.peek().start;
    let version = '1.0';

    if (this.match('DIRECTIVE')) {
      const prev = this.previous();
      version = String(prev.value || '1.0');
      this.skipNewlines();
    }

    const statements: StmtNode[] = [];

    while (!this.isAtEnd()) {
      if (this.check('NEWLINE') || this.check('SEMICOLON')) {
        this.advance();
        continue;
      }
      try {
        const stmt = this.declaration();
        if (stmt) {
          statements.push(stmt);
        }
      } catch (err) {
        this.synchronize();
      }
      this.skipNewlines();
    }

    const endLoc = this.peek().end;
    const program: ProgramNode = {
      type: 'Program',
      version,
      statements,
      span: { start: startLoc, end: endLoc },
    };

    return { program, diagnostics: this.diagnostics };
  }

  private countNode(): void {
    this.nodeCount++;
    if (this.nodeCount > MAX_AST_NODES) {
      throw this.error(
        this.peek(),
        `Script exceeds maximum AST node complexity limit (${MAX_AST_NODES} nodes). Please modularize or simplify the script.`
      );
    }
  }

  // ============================================================
  // Statement Grammar
  // ============================================================

  private declaration(): StmtNode | null {
    this.countNode();

    // indicator(...)
    if (this.check('KW_INDICATOR')) {
      return this.indicatorDeclaration();
    }

    // var x = ...
    if (this.match('KW_VAR')) {
      return this.varDeclaration(true);
    }

    // const x = ...
    if (this.match('KW_CONST')) {
      return this.varDeclaration(false);
    }

    // fn name(...) { ... }
    if (this.match('KW_FN')) {
      return this.fnDeclaration();
    }

    return this.statement();
  }

  private indicatorDeclaration(): IndicatorDeclNode {
    const startTok = this.advance(); // consume 'indicator'
    this.consume('LPAREN', "Expect '(' after 'indicator'");

    let name = 'Custom Indicator';
    let overlay = false;
    let shortTitle: string | undefined;

    // Positional name or named args
    if (!this.check('RPAREN')) {
      if (this.check('LIT_STRING')) {
        name = String(this.advance().value);
        if (this.match('COMMA')) {
          this.parseIndicatorArgs((o, st) => {
            if (o !== undefined) overlay = o;
            if (st !== undefined) shortTitle = st;
          });
        }
      } else {
        this.parseIndicatorArgs((o, st, n) => {
          if (n !== undefined) name = n;
          if (o !== undefined) overlay = o;
          if (st !== undefined) shortTitle = st;
        });
      }
    }

    this.consume('RPAREN', "Expect ')' after indicator parameters");
    const endTok = this.previous();

    return {
      type: 'IndicatorDecl',
      name,
      overlay,
      shortTitle,
      span: { start: startTok.start, end: endTok.end },
    };
  }

  private parseIndicatorArgs(
    cb: (overlay?: boolean, shortTitle?: string, name?: string) => void
  ): void {
    do {
      this.skipNewlines();
      if (this.check('RPAREN')) break;
      if (this.check('IDENTIFIER')) {
        const id = this.advance().value as string;
        this.consume('OP_ASSIGN', `Expect '=' after parameter '${id}' in indicator()`);
        const val = this.expression();
        if (id === 'overlay') {
          if (val.type === 'LiteralExpr' && typeof val.value === 'boolean') {
            cb(val.value, undefined, undefined);
          }
        } else if (id === 'shorttitle' || id === 'shortTitle') {
          if (val.type === 'LiteralExpr' && typeof val.value === 'string') {
            cb(undefined, val.value, undefined);
          }
        } else if (id === 'title' || id === 'name') {
          if (val.type === 'LiteralExpr' && typeof val.value === 'string') {
            cb(undefined, undefined, val.value);
          }
        }
      } else {
        this.expression(); // consume unknown positional arg
      }
    } while (this.match('COMMA'));
  }

  private varDeclaration(isPersistent: boolean): VarDeclStmtNode {
    const startLoc = this.previous().start;
    const nameTok = this.consume('IDENTIFIER', "Expect variable name after 'var' or 'const'");
    this.consume('OP_ASSIGN', "Expect '=' in variable initialization");
    const init = this.expression();
    return {
      type: 'VarDeclStmt',
      isPersistent,
      name: String(nameTok.value),
      init,
      span: { start: startLoc, end: init.span.end },
    };
  }

  private fnDeclaration(): FnDeclStmtNode {
    const startLoc = this.previous().start;
    const nameTok = this.consume('IDENTIFIER', "Expect function name after 'fn'");
    this.consume('LPAREN', "Expect '(' after function name");

    const params: string[] = [];
    if (!this.check('RPAREN')) {
      do {
        this.skipNewlines();
        const paramTok = this.consume('IDENTIFIER', 'Expect parameter name');
        params.push(String(paramTok.value));
      } while (this.match('COMMA'));
    }
    this.consume('RPAREN', "Expect ')' after function parameters");

    const body = this.blockStatement();
    return {
      type: 'FnDeclStmt',
      name: String(nameTok.value),
      params,
      body,
      span: { start: startLoc, end: body.span.end },
    };
  }

  private statement(): StmtNode {
    if (this.match('KW_IF')) return this.ifStatement();
    if (this.match('KW_FOR')) return this.forStatement();
    if (this.match('KW_RETURN')) return this.returnStatement();
    if (this.check('LBRACE')) return this.blockStatement();

    // Destructuring: [a, b, c] = expr
    if (this.check('LBRACKET')) {
      const mark = this.current;
      const names = this.tryParseDestructureList();
      if (names && this.match('OP_ASSIGN')) {
        const val = this.expression();
        return {
          type: 'MultiAssignStmt',
          names,
          value: val,
          span: { start: this.tokens[mark].start, end: val.span.end },
        };
      }
      this.current = mark; // rewind
    }

    // Assignment, Reassignment, or Expression Statement
    return this.assignmentOrExprStatement();
  }

  private tryParseDestructureList(): string[] | null {
    if (!this.match('LBRACKET')) return null;
    const names: string[] = [];
    do {
      this.skipNewlines();
      if (this.check('RBRACKET')) break;
      if (!this.check('IDENTIFIER')) return null;
      names.push(String(this.advance().value));
    } while (this.match('COMMA'));
    if (!this.match('RBRACKET')) return null;
    return names.length > 0 ? names : null;
  }

  private ifStatement(): IfStmtNode {
    const startLoc = this.previous().start;
    const condition = this.expression();
    this.skipNewlines();
    const consequent = this.blockOrSingleStatement();
    this.skipNewlines();

    let alternate: BlockStmtNode | IfStmtNode | undefined;
    if (this.match('KW_ELSE')) {
      this.skipNewlines();
      if (this.match('KW_IF')) {
        alternate = this.ifStatement();
      } else {
        alternate = this.blockOrSingleStatement();
      }
    }

    const endLoc = alternate ? alternate.span.end : consequent.span.end;
    return {
      type: 'IfStmt',
      condition,
      consequent,
      alternate,
      span: { start: startLoc, end: endLoc },
    };
  }

  private forStatement(): ForStmtNode {
    const startLoc = this.previous().start;
    const iterTok = this.consume('IDENTIFIER', "Expect iterator variable name after 'for'");
    this.consume('OP_ASSIGN', "Expect '=' after iterator name in for loop");
    const from = this.expression();
    this.consume('KW_TO', "Expect 'to' in for loop range");
    const to = this.expression();

    let step: ExprNode | undefined;
    if (this.match('KW_BY')) {
      step = this.expression();
    }

    this.skipNewlines();
    const body = this.blockOrSingleStatement();

    return {
      type: 'ForStmt',
      iterator: String(iterTok.value),
      from,
      to,
      step,
      body,
      span: { start: startLoc, end: body.span.end },
    };
  }

  private returnStatement(): ReturnStmtNode {
    const startLoc = this.previous().start;
    let value: ExprNode | undefined;
    if (!this.check('NEWLINE') && !this.check('SEMICOLON') && !this.check('RBRACE') && !this.isAtEnd()) {
      value = this.expression();
    }
    const endLoc = value ? value.span.end : this.previous().end;
    return {
      type: 'ReturnStmt',
      value,
      span: { start: startLoc, end: endLoc },
    };
  }

  private blockStatement(): BlockStmtNode {
    const startTok = this.consume('LBRACE', "Expect '{' to begin block");
    const statements: StmtNode[] = [];
    this.skipNewlines();

    while (!this.check('RBRACE') && !this.isAtEnd()) {
      if (this.check('NEWLINE') || this.check('SEMICOLON')) {
        this.advance();
        continue;
      }
      const stmt = this.declaration();
      if (stmt) statements.push(stmt);
      this.skipNewlines();
    }

    const endTok = this.consume('RBRACE', "Expect '}' to close block");
    return {
      type: 'BlockStmt',
      statements,
      span: { start: startTok.start, end: endTok.end },
    };
  }

  private blockOrSingleStatement(): BlockStmtNode {
    if (this.check('LBRACE')) {
      return this.blockStatement();
    }
    const stmt = this.statement();
    return {
      type: 'BlockStmt',
      statements: [stmt],
      span: stmt.span,
    };
  }

  private assignmentOrExprStatement(): StmtNode {
    const expr = this.expression();

    // Check for reassignment: ident := expr
    if (this.match('OP_REASSIGN')) {
      if (expr.type !== 'IdentifierExpr') {
        throw this.error(this.previous(), 'Invalid target for reassignment (:=). Must be a variable name.');
      }
      const val = this.expression();
      return {
        type: 'ReassignStmt',
        name: expr.name,
        value: val,
        span: { start: expr.span.start, end: val.span.end },
      };
    }

    // Check for assignment: ident = expr
    if (this.match('OP_ASSIGN')) {
      if (expr.type !== 'IdentifierExpr') {
        throw this.error(this.previous(), 'Invalid target for assignment (=). Must be a variable name.');
      }
      const val = this.expression();
      return {
        type: 'AssignStmt',
        name: expr.name,
        value: val,
        span: { start: expr.span.start, end: val.span.end },
      };
    }

    return {
      type: 'ExprStmt',
      expr,
      span: expr.span,
    };
  }

  // ============================================================
  // Expression Grammar
  // ============================================================

  public expression(): ExprNode {
    this.countNode();
    return this.ternary();
  }

  private ternary(): ExprNode {
    const expr = this.logicalOr();

    if (this.match('OP_QUESTION')) {
      this.skipNewlines();
      const consequent = this.expression();
      this.consume('OP_COLON', "Expect ':' in ternary conditional operator");
      this.skipNewlines();
      const alternate = this.expression();
      return {
        type: 'TernaryExpr',
        condition: expr,
        consequent,
        alternate,
        span: { start: expr.span.start, end: alternate.span.end },
      };
    }

    return expr;
  }

  private logicalOr(): ExprNode {
    let expr = this.logicalAnd();

    while (this.match('KW_OR', 'OP_OR')) {
      this.skipNewlines();
      const right = this.logicalAnd();
      expr = {
        type: 'BinaryExpr',
        op: 'or',
        left: expr,
        right,
        span: { start: expr.span.start, end: right.span.end },
      };
    }

    return expr;
  }

  private logicalAnd(): ExprNode {
    let expr = this.equality();

    while (this.match('KW_AND', 'OP_AND')) {
      this.skipNewlines();
      const right = this.equality();
      expr = {
        type: 'BinaryExpr',
        op: 'and',
        left: expr,
        right,
        span: { start: expr.span.start, end: right.span.end },
      };
    }

    return expr;
  }

  private equality(): ExprNode {
    let expr = this.relational();

    while (this.match('OP_EQ', 'OP_NEQ')) {
      const op = this.previous().type === 'OP_EQ' ? '==' : '!=';
      this.skipNewlines();
      const right = this.relational();
      expr = {
        type: 'BinaryExpr',
        op,
        left: expr,
        right,
        span: { start: expr.span.start, end: right.span.end },
      };
    }

    return expr;
  }

  private relational(): ExprNode {
    let expr = this.additive();

    while (this.match('OP_LT', 'OP_LTE', 'OP_GT', 'OP_GTE')) {
      const tokType = this.previous().type;
      const op =
        tokType === 'OP_LT' ? '<' : tokType === 'OP_LTE' ? '<=' : tokType === 'OP_GT' ? '>' : '>=';
      this.skipNewlines();
      const right = this.additive();
      expr = {
        type: 'BinaryExpr',
        op,
        left: expr,
        right,
        span: { start: expr.span.start, end: right.span.end },
      };
    }

    return expr;
  }

  private additive(): ExprNode {
    let expr = this.multiplicative();

    while (this.match('OP_PLUS', 'OP_MINUS')) {
      const op = this.previous().type === 'OP_PLUS' ? '+' : '-';
      this.skipNewlines();
      const right = this.multiplicative();
      expr = {
        type: 'BinaryExpr',
        op,
        left: expr,
        right,
        span: { start: expr.span.start, end: right.span.end },
      };
    }

    return expr;
  }

  private multiplicative(): ExprNode {
    let expr = this.unary();

    while (this.match('OP_MUL', 'OP_DIV', 'OP_MOD')) {
      const tokType = this.previous().type;
      const op = tokType === 'OP_MUL' ? '*' : tokType === 'OP_DIV' ? '/' : '%';
      this.skipNewlines();
      const right = this.unary();
      expr = {
        type: 'BinaryExpr',
        op,
        left: expr,
        right,
        span: { start: expr.span.start, end: right.span.end },
      };
    }

    return expr;
  }

  private unary(): ExprNode {
    if (this.match('OP_MINUS', 'OP_NOT', 'KW_NOT')) {
      const tokType = this.previous().type;
      const op = tokType === 'OP_MINUS' ? '-' : 'not';
      const right = this.unary();
      return {
        type: 'UnaryExpr',
        op,
        argument: right,
        span: { start: this.previous().start, end: right.span.end },
      };
    }

    return this.postfix();
  }

  private postfix(): ExprNode {
    let expr = this.primary();

    while (true) {
      if (this.match('DOT')) {
        const propTok = this.consume('IDENTIFIER', "Expect property name after '.'");
        expr = {
          type: 'MemberExpr',
          object: expr,
          property: String(propTok.value),
          span: { start: expr.span.start, end: propTok.end },
        };
      } else if (this.match('LPAREN')) {
        expr = this.finishCall(expr);
      } else if (this.match('LBRACKET')) {
        const offset = this.expression();
        const endTok = this.consume('RBRACKET', "Expect ']' after history index");
        expr = {
          type: 'IndexExpr',
          target: expr,
          offset,
          span: { start: expr.span.start, end: endTok.end },
        };
      } else {
        break;
      }
    }

    return expr;
  }

  private finishCall(callee: ExprNode): CallExprNode {
    const args: CallArgument[] = [];
    this.skipNewlines();

    if (!this.check('RPAREN')) {
      do {
        this.skipNewlines();
        if (this.check('RPAREN')) break;

        // Named arg: id = expr
        if (this.check('IDENTIFIER') && this.checkNext('OP_ASSIGN')) {
          const nameTok = this.advance();
          this.advance(); // consume '='
          const val = this.expression();
          args.push({
            type: 'NamedArg',
            name: String(nameTok.value),
            value: val,
            span: { start: nameTok.start, end: val.span.end },
          });
        } else {
          args.push(this.expression());
        }
      } while (this.match('COMMA'));
    }

    this.skipNewlines();
    const endTok = this.consume('RPAREN', "Expect ')' after function call arguments");
    return {
      type: 'CallExpr',
      callee,
      args,
      span: { start: callee.span.start, end: endTok.end },
    };
  }

  private primary(): ExprNode {
    if (this.match('KW_FALSE')) {
      const prev = this.previous();
      return { type: 'LiteralExpr', rawType: 'boolean', value: false, span: { start: prev.start, end: prev.end } };
    }
    if (this.match('KW_TRUE')) {
      const prev = this.previous();
      return { type: 'LiteralExpr', rawType: 'boolean', value: true, span: { start: prev.start, end: prev.end } };
    }
    if (this.match('KW_NA')) {
      const prev = this.previous();
      return { type: 'LiteralExpr', rawType: 'na', value: null, span: { start: prev.start, end: prev.end } };
    }
    if (this.match('LIT_NUMBER')) {
      const prev = this.previous();
      return {
        type: 'LiteralExpr',
        rawType: 'number',
        value: Number(prev.value),
        span: { start: prev.start, end: prev.end },
      };
    }
    if (this.match('LIT_STRING')) {
      const prev = this.previous();
      return {
        type: 'LiteralExpr',
        rawType: 'string',
        value: String(prev.value),
        span: { start: prev.start, end: prev.end },
      };
    }
    if (this.match('IDENTIFIER')) {
      const prev = this.previous();
      return {
        type: 'IdentifierExpr',
        name: String(prev.value),
        span: { start: prev.start, end: prev.end },
      };
    }

    // Grouping (expr)
    if (this.match('LPAREN')) {
      const startLoc = this.previous().start;
      this.skipNewlines();
      const expr = this.expression();
      this.skipNewlines();
      const endTok = this.consume('RPAREN', "Expect ')' after expression");
      return {
        ...expr,
        span: { start: startLoc, end: endTok.end },
      };
    }

    // Tuple literal [a, b, ...]
    if (this.match('LBRACKET')) {
      const startLoc = this.previous().start;
      const elements: ExprNode[] = [];
      this.skipNewlines();
      if (!this.check('RBRACKET')) {
        do {
          this.skipNewlines();
          if (this.check('RBRACKET')) break;
          elements.push(this.expression());
        } while (this.match('COMMA'));
      }
      this.skipNewlines();
      const endTok = this.consume('RBRACKET', "Expect ']' after tuple literal");
      return {
        type: 'TupleExpr',
        elements,
        span: { start: startLoc, end: endTok.end },
      };
    }

    throw this.error(this.peek(), `Unexpected token '${this.peek().raw || this.peek().type}' in expression`);
  }

  // ============================================================
  // Helpers
  // ============================================================

  private match(...types: TokenType[]): boolean {
    for (const t of types) {
      if (this.check(t)) {
        this.advance();
        return true;
      }
    }
    return false;
  }

  private check(type: TokenType): boolean {
    if (this.isAtEnd()) return false;
    return this.peek().type === type;
  }

  private checkNext(type: TokenType): boolean {
    if (this.current + 1 >= this.tokens.length) return false;
    return this.tokens[this.current + 1].type === type;
  }

  private advance(): Token {
    if (!this.isAtEnd()) this.current++;
    return this.previous();
  }

  private isAtEnd(): boolean {
    return this.peek().type === 'EOF';
  }

  private peek(): Token {
    return this.tokens[this.current];
  }

  private previous(): Token {
    return this.tokens[this.current - 1];
  }

  private consume(type: TokenType, message: string): Token {
    if (this.check(type)) return this.advance();
    throw this.error(this.peek(), message);
  }

  private skipNewlines(): void {
    while (this.check('NEWLINE')) {
      this.advance();
    }
  }

  private error(token: Token, message: string): Error {
    const diag: MevoDiagnostic = {
      severity: 'error',
      message,
      line: token.start.line,
      col: token.start.col,
      endLine: token.end.line,
      endCol: token.end.col,
    };
    this.diagnostics.push(diag);
    return new Error(`[ParseError ${token.start.line}:${token.start.col}] ${message}`);
  }

  private synchronize(): void {
    this.advance();
    while (!this.isAtEnd()) {
      if (this.previous().type === 'NEWLINE' || this.previous().type === 'SEMICOLON') return;
      switch (this.peek().type) {
        case 'KW_INDICATOR':
        case 'KW_VAR':
        case 'KW_CONST':
        case 'KW_IF':
        case 'KW_FOR':
        case 'KW_FN':
        case 'KW_RETURN':
          return;
      }
      this.advance();
    }
  }
}
