/**
 * MEVO Script v1.0 — Lexer / Tokenizer
 * 
 * Scans MEVO Script source code into a clean token stream with precise 1-indexed source spans.
 */

import type { MevoDiagnostic, SourceLocation, Token, TokenType } from './types.ts';

const KEYWORDS: Record<string, TokenType> = {
  indicator: 'KW_INDICATOR',
  var: 'KW_VAR',
  const: 'KW_CONST',
  if: 'KW_IF',
  else: 'KW_ELSE',
  for: 'KW_FOR',
  to: 'KW_TO',
  by: 'KW_BY',
  return: 'KW_RETURN',
  fn: 'KW_FN',
  and: 'KW_AND',
  or: 'KW_OR',
  not: 'KW_NOT',
  true: 'KW_TRUE',
  false: 'KW_FALSE',
  na: 'KW_NA',
};

export class Lexer {
  private pos = 0;
  private line = 1;
  private col = 1;
  private readonly tokens: Token[] = [];
  private readonly diagnostics: MevoDiagnostic[] = [];
  private readonly source: string;

  constructor(source: string) {
    this.source = source;
  }

  public tokenize(): { tokens: Token[]; diagnostics: MevoDiagnostic[] } {
    while (this.pos < this.source.length) {
      const ch = this.source[this.pos];

      // Newlines
      if (ch === '\n') {
        const start = this.loc();
        this.pos++;
        this.line++;
        this.col = 1;
        const end = this.loc();
        this.tokens.push({
          type: 'NEWLINE',
          value: '\n',
          raw: '\n',
          start,
          end,
        });
        continue;
      }

      if (ch === '\r') {
        this.pos++;
        if (this.source[this.pos] === '\n') {
          const start = this.loc();
          this.pos++;
          this.line++;
          this.col = 1;
          const end = this.loc();
          this.tokens.push({
            type: 'NEWLINE',
            value: '\n',
            raw: '\r\n',
            start,
            end,
          });
        }
        continue;
      }

      // Whitespace (except newline)
      if (ch === ' ' || ch === '\t') {
        this.advance();
        continue;
      }

      // Directive or Comment
      if (ch === '/' && this.source[this.pos + 1] === '/') {
        // Check for //@version=...
        if (this.source.slice(this.pos, this.pos + 10) === '//@version') {
          const start = this.loc();
          let lineEnd = this.source.indexOf('\n', this.pos);
          if (lineEnd === -1) lineEnd = this.source.length;
          const text = this.source.slice(this.pos, lineEnd);
          const raw = text;
          const match = text.match(/^\/\/@version\s*=\s*([0-9.]+)/);
          const version = match ? match[1] : '1';
          this.advanceChars(text.length);
          this.tokens.push({
            type: 'DIRECTIVE',
            value: version,
            raw,
            start,
            end: this.loc(),
          });
          continue;
        }

        // Regular single-line comment: skip to line end
        while (this.pos < this.source.length && this.source[this.pos] !== '\n') {
          this.advance();
        }
        continue;
      }

      // Block comments: /* ... */
      if (ch === '/' && this.source[this.pos + 1] === '*') {
        const start = this.loc();
        this.advanceChars(2);
        let closed = false;
        while (this.pos < this.source.length) {
          if (this.source[this.pos] === '*' && this.source[this.pos + 1] === '/') {
            this.advanceChars(2);
            closed = true;
            break;
          }
          if (this.source[this.pos] === '\n') {
            this.line++;
            this.col = 1;
            this.pos++;
          } else {
            this.advance();
          }
        }
        if (!closed) {
          this.diagnostics.push({
            severity: 'error',
            message: 'Unterminated block comment',
            line: start.line,
            col: start.col,
            endLine: this.line,
            endCol: this.col,
          });
        }
        continue;
      }

      // Numbers (integers, floats, exponents)
      if (this.isDigit(ch) || (ch === '.' && this.isDigit(this.source[this.pos + 1]))) {
        this.lexNumber();
        continue;
      }

      // Strings ('...' or "...")
      if (ch === '"' || ch === "'") {
        this.lexString(ch);
        continue;
      }

      // Identifiers or Keywords
      if (this.isIdentStart(ch)) {
        this.lexIdentifier();
        continue;
      }

      // Operators and Delimiters
      const start = this.loc();
      const next = this.source[this.pos + 1];

      if (ch === ':' && next === '=') {
        this.advanceChars(2);
        this.tokens.push({ type: 'OP_REASSIGN', value: ':=', raw: ':=', start, end: this.loc() });
        continue;
      }
      if (ch === '=' && next === '=') {
        this.advanceChars(2);
        this.tokens.push({ type: 'OP_EQ', value: '==', raw: '==', start, end: this.loc() });
        continue;
      }
      if (ch === '!' && next === '=') {
        this.advanceChars(2);
        this.tokens.push({ type: 'OP_NEQ', value: '!=', raw: '!=', start, end: this.loc() });
        continue;
      }
      if (ch === '<' && next === '=') {
        this.advanceChars(2);
        this.tokens.push({ type: 'OP_LTE', value: '<=', raw: '<=', start, end: this.loc() });
        continue;
      }
      if (ch === '>' && next === '=') {
        this.advanceChars(2);
        this.tokens.push({ type: 'OP_GTE', value: '>=', raw: '>=', start, end: this.loc() });
        continue;
      }
      if (ch === '&' && next === '&') {
        this.advanceChars(2);
        this.tokens.push({ type: 'OP_AND', value: 'and', raw: '&&', start, end: this.loc() });
        continue;
      }
      if (ch === '|' && next === '|') {
        this.advanceChars(2);
        this.tokens.push({ type: 'OP_OR', value: 'or', raw: '||', start, end: this.loc() });
        continue;
      }

      // Single char operators & punctuation
      switch (ch) {
        case '=':
          this.advance();
          this.tokens.push({ type: 'OP_ASSIGN', value: '=', raw: '=', start, end: this.loc() });
          break;
        case '<':
          this.advance();
          this.tokens.push({ type: 'OP_LT', value: '<', raw: '<', start, end: this.loc() });
          break;
        case '>':
          this.advance();
          this.tokens.push({ type: 'OP_GT', value: '>', raw: '>', start, end: this.loc() });
          break;
        case '+':
          this.advance();
          this.tokens.push({ type: 'OP_PLUS', value: '+', raw: '+', start, end: this.loc() });
          break;
        case '-':
          this.advance();
          this.tokens.push({ type: 'OP_MINUS', value: '-', raw: '-', start, end: this.loc() });
          break;
        case '*':
          this.advance();
          this.tokens.push({ type: 'OP_MUL', value: '*', raw: '*', start, end: this.loc() });
          break;
        case '/':
          this.advance();
          this.tokens.push({ type: 'OP_DIV', value: '/', raw: '/', start, end: this.loc() });
          break;
        case '%':
          this.advance();
          this.tokens.push({ type: 'OP_MOD', value: '%', raw: '%', start, end: this.loc() });
          break;
        case '?':
          this.advance();
          this.tokens.push({ type: 'OP_QUESTION', value: '?', raw: '?', start, end: this.loc() });
          break;
        case ':':
          this.advance();
          this.tokens.push({ type: 'OP_COLON', value: ':', raw: ':', start, end: this.loc() });
          break;
        case '!':
          this.advance();
          this.tokens.push({ type: 'OP_NOT', value: 'not', raw: '!', start, end: this.loc() });
          break;
        case '(':
          this.advance();
          this.tokens.push({ type: 'LPAREN', value: '(', raw: '(', start, end: this.loc() });
          break;
        case ')':
          this.advance();
          this.tokens.push({ type: 'RPAREN', value: ')', raw: ')', start, end: this.loc() });
          break;
        case '[':
          this.advance();
          this.tokens.push({ type: 'LBRACKET', value: '[', raw: '[', start, end: this.loc() });
          break;
        case ']':
          this.advance();
          this.tokens.push({ type: 'RBRACKET', value: ']', raw: ']', start, end: this.loc() });
          break;
        case '{':
          this.advance();
          this.tokens.push({ type: 'LBRACE', value: '{', raw: '{', start, end: this.loc() });
          break;
        case '}':
          this.advance();
          this.tokens.push({ type: 'RBRACE', value: '}', raw: '}', start, end: this.loc() });
          break;
        case ',':
          this.advance();
          this.tokens.push({ type: 'COMMA', value: ',', raw: ',', start, end: this.loc() });
          break;
        case '.':
          this.advance();
          this.tokens.push({ type: 'DOT', value: '.', raw: '.', start, end: this.loc() });
          break;
        case ';':
          this.advance();
          this.tokens.push({ type: 'SEMICOLON', value: ';', raw: ';', start, end: this.loc() });
          break;
        default:
          this.diagnostics.push({
            severity: 'error',
            message: `Unexpected character '${ch}'`,
            line: start.line,
            col: start.col,
            endLine: start.line,
            endCol: start.col + 1,
          });
          this.advance();
          break;
      }
    }

    const eofLoc = this.loc();
    this.tokens.push({
      type: 'EOF',
      value: null,
      raw: '',
      start: eofLoc,
      end: eofLoc,
    });

    return { tokens: this.tokens, diagnostics: this.diagnostics };
  }

  private loc(): SourceLocation {
    return { line: this.line, col: this.col, offset: this.pos };
  }

  private advance(): void {
    this.pos++;
    this.col++;
  }

  private advanceChars(n: number): void {
    this.pos += n;
    this.col += n;
  }

  private isDigit(ch: string | undefined): boolean {
    return ch !== undefined && ch >= '0' && ch <= '9';
  }

  private isIdentStart(ch: string | undefined): boolean {
    return ch !== undefined && ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_');
  }

  private isIdentPart(ch: string | undefined): boolean {
    return this.isIdentStart(ch) || this.isDigit(ch);
  }

  private lexNumber(): void {
    const start = this.loc();
    let str = '';

    while (this.isDigit(this.source[this.pos])) {
      str += this.source[this.pos];
      this.advance();
    }

    if (this.source[this.pos] === '.' && this.isDigit(this.source[this.pos + 1])) {
      str += '.';
      this.advance();
      while (this.isDigit(this.source[this.pos])) {
        str += this.source[this.pos];
        this.advance();
      }
    }

    // Exponent e.g. 1e-4
    if (this.source[this.pos] === 'e' || this.source[this.pos] === 'E') {
      str += this.source[this.pos];
      this.advance();
      if (this.source[this.pos] === '+' || this.source[this.pos] === '-') {
        str += this.source[this.pos];
        this.advance();
      }
      while (this.isDigit(this.source[this.pos])) {
        str += this.source[this.pos];
        this.advance();
      }
    }

    const val = Number(str);
    this.tokens.push({
      type: 'LIT_NUMBER',
      value: Number.isFinite(val) ? val : 0,
      raw: str,
      start,
      end: this.loc(),
    });
  }

  private lexString(quoteChar: string): void {
    const start = this.loc();
    this.advance(); // consume opening quote
    let str = '';
    let escaped = false;
    let closed = false;

    while (this.pos < this.source.length) {
      const ch = this.source[this.pos];
      if (ch === '\n') {
        this.diagnostics.push({
          severity: 'error',
          message: 'Unterminated string literal (newline in string)',
          line: start.line,
          col: start.col,
          endLine: this.line,
          endCol: this.col,
        });
        break;
      }

      if (escaped) {
        switch (ch) {
          case 'n':
            str += '\n';
            break;
          case 't':
            str += '\t';
            break;
          case 'r':
            str += '\r';
            break;
          case '"':
            str += '"';
            break;
          case "'":
            str += "'";
            break;
          case '\\':
            str += '\\';
            break;
          default:
            str += ch;
            break;
        }
        escaped = false;
        this.advance();
      } else if (ch === '\\') {
        escaped = true;
        this.advance();
      } else if (ch === quoteChar) {
        this.advance(); // consume closing quote
        closed = true;
        break;
      } else {
        str += ch;
        this.advance();
      }
    }

    if (!closed && this.pos >= this.source.length) {
      this.diagnostics.push({
        severity: 'error',
        message: 'Unterminated string literal',
        line: start.line,
        col: start.col,
        endLine: this.line,
        endCol: this.col,
      });
    }

    this.tokens.push({
      type: 'LIT_STRING',
      value: str,
      raw: this.source.slice(start.offset, this.pos),
      start,
      end: this.loc(),
    });
  }

  private lexIdentifier(): void {
    const start = this.loc();
    let name = '';

    while (this.isIdentPart(this.source[this.pos])) {
      name += this.source[this.pos];
      this.advance();
    }

    const kwType = KEYWORDS[name];
    if (kwType) {
      let val: boolean | null | string = name;
      if (kwType === 'KW_TRUE') val = true;
      else if (kwType === 'KW_FALSE') val = false;
      else if (kwType === 'KW_NA') val = null;

      this.tokens.push({
        type: kwType,
        value: val,
        raw: name,
        start,
        end: this.loc(),
      });
    } else {
      this.tokens.push({
        type: 'IDENTIFIER',
        value: name,
        raw: name,
        start,
        end: this.loc(),
      });
    }
  }
}
