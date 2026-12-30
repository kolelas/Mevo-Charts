/**
 * MEVO Script Studio — CodeMirror 6 Custom Language Editor
 * 
 * Features:
 * - Syntax highlighting for MEVO Script v1.0
 * - Line numbers and fold gutters
 * - Bracket matching and close brackets
 * - Autocompletion powered by MEVO_SCRIPT_DOCS
 * - In-editor compiler lint squiggles
 * - Undo/redo history and search
 * - Dark MEVO institutional styling
 */

import React, { useEffect, useRef } from 'react';
import { EditorState, Extension } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  highlightActiveLine,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  StreamLanguage,
  foldGutter,
  bracketMatching,
  syntaxHighlighting,
  HighlightStyle,
} from '@codemirror/language';
import { searchKeymap } from '@codemirror/search';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  CompletionContext,
  CompletionResult,
} from '@codemirror/autocomplete';
import { setDiagnostics, Diagnostic, lintGutter } from '@codemirror/lint';
import { tags } from '@lezer/highlight';
import { MEVO_SCRIPT_DOCS } from '../engine/mevoscript/stdlib';
import { FONT_MONO } from '../engine/typography';
import type { MevoDiagnostic } from '../engine/mevoscript/types';

// ============================================================
// MEVO Script Syntax Highlighting Tokenizer for StreamLanguage
// ============================================================

const KEYWORDS = new Set([
  'indicator',
  'var',
  'const',
  'if',
  'else',
  'for',
  'to',
  'by',
  'return',
  'fn',
  'and',
  'or',
  'not',
  'true',
  'false',
  'na',
]);

const BUILTIN_NAMESPACES = new Set([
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

const BUILTIN_SERIES = new Set([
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

const BUILTIN_FUNCTIONS = new Set(['plot', 'hline', 'plotshape', 'marker', 'bgcolor', 'na', 'nz', 'iff']);

export const mevoScriptLanguage = StreamLanguage.define({
  name: 'mevoscript',
  startState() {
    return { inBlockComment: false };
  },
  token(stream, state) {
    if (state.inBlockComment) {
      if (stream.match('*/')) {
        state.inBlockComment = false;
        return 'comment';
      }
      stream.next();
      return 'comment';
    }

    // Directives: //@version=1
    if (stream.match(/^\/\/@version[^\n]*/)) {
      return 'meta';
    }

    // Single line comments
    if (stream.match(/^\/\/[^\n]*/)) {
      return 'comment';
    }

    // Block comments: /* ... */
    if (stream.match('/*')) {
      state.inBlockComment = true;
      return 'comment';
    }

    // Strings
    if (stream.match(/^"([^"\\]|\\.)*"/)) {
      return 'string';
    }
    if (stream.match(/^'([^'\\]|\\.)*'/)) {
      return 'string';
    }

    // Numbers
    if (stream.match(/^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?/)) {
      return 'number';
    }

    // Operators
    if (stream.match(/^(:=|==|!=|<=|>=|&&|\|\||[=+\-*/%?:!<>])/)) {
      return 'operator';
    }

    // Punctuation
    if (stream.match(/^[()[\]{},.]/)) {
      return 'punctuation';
    }

    // Identifiers & Keywords
    if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_]*/)) {
      const word = stream.current();
      if (KEYWORDS.has(word)) {
        if (word === 'true' || word === 'false' || word === 'na') return 'bool';
        return 'keyword';
      }
      if (BUILTIN_NAMESPACES.has(word)) return 'namespace';
      if (BUILTIN_SERIES.has(word)) return 'variableName.special';
      if (BUILTIN_FUNCTIONS.has(word)) return 'function(variableName)';
      return 'variableName';
    }

    stream.next();
    return null;
  },
});

// ============================================================
// Institutional Dark Syntax Theme
// ============================================================

export const mevoHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#38BDF8', fontWeight: '600' },
  { tag: tags.meta, color: '#F59E0B', fontStyle: 'italic', fontWeight: '600' },
  { tag: tags.comment, color: '#7C8598', fontStyle: 'italic' },
  { tag: tags.string, color: '#34D399' },
  { tag: tags.number, color: '#FBBF24' },
  { tag: tags.bool, color: '#F472B6', fontWeight: '600' },
  { tag: tags.operator, color: '#E2E8F0' },
  { tag: tags.punctuation, color: '#A9B2C3' },
  { tag: tags.variableName, color: '#E2E8F0' },
  { tag: tags.special(tags.variableName), color: '#2EC4B6', fontWeight: '600' },
  { tag: tags.function(tags.variableName), color: '#60A5FA' },
  { tag: tags.namespace, color: '#A78BFA', fontWeight: '600' },
]);

export const mevoEditorTheme = EditorView.theme(
  {
    '&': {
      color: '#F0F3F8',
      backgroundColor: '#090E1B',
      fontFamily: FONT_MONO,
      fontSize: '13px',
      height: '100%',
    },
    '.cm-content': {
      caretColor: '#2EC4B6',
      lineHeight: '1.6',
      padding: '8px 0',
    },
    '&.cm-focused .cm-cursor': {
      borderLeftColor: '#2EC4B6',
      borderLeftWidth: '2px',
    },
    '&.cm-focused .cm-selectionBackground, ::selection': {
      backgroundColor: '#1E293B',
    },
    '.cm-selectionMatch': {
      backgroundColor: '#33415580',
    },
    '.cm-gutters': {
      backgroundColor: '#070B16',
      color: '#64748B',
      borderRight: '1px solid #1E293B',
      paddingRight: '8px',
    },
    '.cm-activeLine': {
      backgroundColor: '#0F172A50',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#0F172A',
      color: '#2EC4B6',
      fontWeight: '600',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: '#1E293B',
      border: 'none',
      color: '#94A3B8',
    },
    '.cm-tooltip': {
      backgroundColor: '#0F172A',
      border: 'none',
      boxShadow: '0 10px 28px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
      color: '#E2E8F0',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: '#1E293B',
      color: '#2EC4B6',
    },
  },
  { dark: true }
);

// ============================================================
// Autocompletion Provider
// ============================================================

function mevoCompletionSource(context: CompletionContext): CompletionResult | null {
  const word = context.matchBefore(/[\w.]*/);
  if (!word || (word.from === word.to && !context.explicit)) return null;

  const query = word.text.toLowerCase();

  const options = MEVO_SCRIPT_DOCS.map((doc) => ({
    label: doc.name,
    type: doc.category === 'ta' || doc.category === 'math' ? 'function' : 'variable',
    detail: doc.returnType,
    info: `${doc.signature}\n\n${doc.description}\n\nExample:\n${doc.example}`,
  }));

  // Add keywords and directives
  options.push(
    { label: '//@version=1', type: 'keyword', detail: 'Directive', info: 'MEVO Script version 1.0 directive' },
    { label: 'indicator', type: 'keyword', detail: 'Declaration', info: 'indicator(title, overlay = false)' },
    { label: 'var', type: 'keyword', detail: 'Keyword', info: 'Persistent state variable across candles' },
    { label: 'const', type: 'keyword', detail: 'Keyword', info: 'Local constant definition' },
    { label: 'plot', type: 'function', detail: 'void', info: 'plot(series, title = "", color = color.blue)' },
    { label: 'hline', type: 'function', detail: 'void', info: 'hline(price, title = "", color = color.gray)' },
    { label: 'plotshape', type: 'function', detail: 'void', info: 'plotshape(condition, title = "", color = color.teal)' },
    { label: 'input.int', type: 'function', detail: 'int', info: 'input.int(defval, title = "", min = 1, max = 100)' },
    { label: 'input.float', type: 'function', detail: 'float', info: 'input.float(defval, title = "", step = 0.1)' },
    { label: 'input.bool', type: 'function', detail: 'bool', info: 'input.bool(defval, title = "")' },
    { label: 'color.teal', type: 'variable', detail: 'color', info: 'MEVO Primary Bullish Teal (#2EC4B6)' },
    { label: 'color.red', type: 'variable', detail: 'color', info: 'MEVO Primary Bearish Coral (#E05A5A)' },
    { label: 'color.blue', type: 'variable', detail: 'color', info: 'MEVO Institutional Blue (#2563EB)' },
    { label: 'color.orange', type: 'variable', detail: 'color', info: 'MEVO Accent Amber (#F59E0B)' }
  );

  const filtered = options.filter((o) => o.label.toLowerCase().includes(query));

  return {
    from: word.from,
    options: filtered,
  };
}

export interface MevoCodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  diagnostics?: MevoDiagnostic[];
  onCursorChange?: (line: number, col: number) => void;
  onSaveShortcut?: () => void;
  readOnly?: boolean;
}

export const MevoCodeEditor: React.FC<MevoCodeEditorProps> = ({
  value,
  onChange,
  diagnostics = [],
  onCursorChange,
  onSaveShortcut,
  readOnly = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const initialValueRef = useRef(value);
  const initialReadOnlyRef = useRef(readOnly);
  const onChangeRef = useRef(onChange);
  const onCursorChangeRef = useRef(onCursorChange);
  const onSaveShortcutRef = useRef(onSaveShortcut);
  onChangeRef.current = onChange;
  onCursorChangeRef.current = onCursorChange;
  onSaveShortcutRef.current = onSaveShortcut;

  // Initialize CodeMirror instance
  useEffect(() => {
    if (!containerRef.current) return;

    const baseExtensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      EditorState.allowMultipleSelections.of(true),
      bracketMatching(),
      closeBrackets(),
      highlightActiveLine(),
      lintGutter(),
      mevoScriptLanguage,
      syntaxHighlighting(mevoHighlightStyle),
      mevoEditorTheme,
      autocompletion({ override: [mevoCompletionSource] }),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        indentWithTab,
        {
          key: 'Mod-s',
          run: () => {
            if (onSaveShortcutRef.current) onSaveShortcutRef.current();
            return true;
          },
        },
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          const docStr = update.state.doc.toString();
          onChangeRef.current(docStr);
        }
        if (update.selectionSet && onCursorChangeRef.current) {
          const pos = update.state.selection.main.head;
          const line = update.state.doc.lineAt(pos);
          const col = pos - line.from + 1;
          onCursorChangeRef.current(line.number, col);
        }
      }),
      EditorState.readOnly.of(initialReadOnlyRef.current),
    ];

    const state = EditorState.create({
      doc: initialValueRef.current,
      extensions: baseExtensions,
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });

    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Update editor content when value changes externally (e.g. switching tabs or loading script)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (value !== currentDoc) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [value]);

  // Sync linter diagnostics
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    const cmDiagnostics: Diagnostic[] = diagnostics.map((d) => {
      const doc = view.state.doc;
      const safeLine = Math.max(1, Math.min(doc.lines, d.line));
      const lineObj = doc.line(safeLine);
      const from = Math.min(lineObj.to, lineObj.from + Math.max(0, d.col - 1));
      const to = Math.min(lineObj.to, Math.max(from + 1, lineObj.from + Math.max(0, d.endCol - 1)));

      return {
        from,
        to,
        severity: d.severity === 'error' ? 'error' : d.severity === 'warning' ? 'warning' : 'info',
        message: d.message,
      };
    });

    view.dispatch(setDiagnostics(view.state, cmDiagnostics));
  }, [diagnostics]);

  return <div ref={containerRef} className="h-full w-full overflow-hidden text-left" />;
};
