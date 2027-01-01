/**
 * MEVO CHARTS AI — MEVO Script Studio IDE, Language Grammar & Anti-Repaint Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const SCRIPT_STUDIO_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_script_studio_and_mevoscript',
  title: 'MEVO Script v1.0 IDE, Causal Interpreter, Header Repair & Chart Attachment',
  moduleId: 'script_studio',
  featureIds: [
    'script_studio.ide_and_language',
    'script_studio.causal_sandbox_and_attach',
  ],
  skillIds: ['indicator_mevo_script_creation', 'technical_indicator_engineering', 'validation_quality_auditor'],
  learningResourceIds: ['src_tradingview_pine', 'src_mevo_indicators', 'src_lopez_prado_afml'],
  triggerKeywords: [
    'mevo script',
    'mevoscript',
    'script studio',
    'custom indicator',
    'custom script',
    '//@mevoscript',
    'study(',
    'plot(',
    'repaint',
    'anti-repaint',
    'pine script',
    'compile script',
  ],
  summary:
    'Covers ScriptStudioModal CodeMirror IDE, MEVO Script v1.0 lexer/parser/compiler (`//@mevoscript=1`, `study(...)`, causal `input.*` / `ta.*`, `plot(...)`), automated causal/anti-repaint checking, safe header repair, and chart attachment (`mevo_custom_scripts_v1`).',
  workflowChecklist: [
    'Author strictly valid MEVO Script v1.0 (`//@mevoscript=1`, `study("...", overlay=...)`, causal `ta.*`, `plot(...)`).',
    'Audit generated code via `inspectMevoScriptSource` and ask clarification cleanly on underspecified custom script ideas.',
    'Forbid forward bar indexing / negative look-ahead offsets so custom studies cannot repaint historical bars.',
    'Guide user cleanly when clicking Save & Attach in inline cards or ScriptStudioModal rather than inventing Pine v5 or MQL5 syntax.',
  ],
  parameterGuide: [
    'Required header: `//@mevoscript=1` followed by `study("Name", overlay=true|false)`.',
    'Use `open_module("script_studio")` when user explicitly asks to open the Script Studio IDE.',
  ],
  positiveExamples: [
    {
      prompt: 'Write a causal MEVO Script indicator plotting fast/slow EMA crossover arrows.',
      expectedOutcome: 'Emits verified `//@mevoscript=1` code audited for zero future-offset repainting and offers Save & Attach.',
      why: 'Produces compilable native MEVO Script v1.0 instead of incompatible Pine v5 code.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Create a custom indicator using MQL5 OnTick or Pine request.security lookahead=barmerge.lookahead_on.',
      expectedOutcome: 'Explains MEVO Script v1.0 syntax constraints cleanly and refuses look-ahead repainting constructs.',
      why: 'Maintains strict causal determinism and sandbox fidelity.',
    },
  ],
  constraintsAndLimitations: [
    'Runs strictly inside deterministic browser sandboxed interpreter; no external network or filesystem calls.',
    'Chart attachment executes through explicit user click in MevoScriptInlineCard or ScriptStudioModal.',
  ],
  compactPromptSnippet:
    'MEVO SCRIPT: Generate strictly valid `//@mevoscript=1` causal code (`study(...)`, `input.*`, `ta.*`, `plot(...)`). Verify via inspectMevoScriptSource; reject look-ahead/negative offsets and incompatible Pine v5/MQL5 constructs; open IDE via open_module("script_studio").',
};
