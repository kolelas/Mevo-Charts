/**
 * MEVO CHARTS AI — Trading Journal, CSV Import, Classification & Attribution Math Learning
 */

import type { FeatureLearningPackage } from '../types.ts';

export const JOURNAL_LEARNING_PACKAGE: FeatureLearningPackage = {
  id: 'learn_journal_and_attribution',
  title: 'Trading Journal Workspace, Classification Separation, CSV Import & Expectancy Math',
  moduleId: 'journal',
  featureIds: [
    'journal.workspace_and_query',
    'journal.logging_and_classification',
    'journal.analytics_and_attribution',
  ],
  skillIds: ['journal_research_attribution', 'quantitative_mathematics', 'validation_quality_auditor'],
  learningResourceIds: ['src_mevo_architecture', 'src_mevo_quant_strategy', 'src_cfa_curriculum'],
  triggerKeywords: [
    'journal',
    'trade log',
    'log trade',
    'research note',
    'attribution',
    'expectancy',
    'win rate',
    'profit factor',
    'r-multiple',
    'csv import',
    'actual_imported',
    'hypothetical_replay',
  ],
  summary:
    'Covers JournalWorkspaceModal, CSV importer, confirmation-gated `log_journal_entry`, strict 4-bucket classification separation (`actual_imported`, `manual_historical`, `hypothetical_replay`, `research_observation`), and attribution math (`calculations.ts`).',
  workflowChecklist: [
    'Call `query_journal` before answering about past trades, notes, win rate, or strategy attribution.',
    'Keep `actual_imported` separated from `manual_historical` and `hypothetical_replay` — never merge simulated fills into verified performance.',
    'Require explicit user-supplied `entryPrice` and `positionSize` for `log_journal_entry(operation="create_trade")`; always require user confirmation.',
    'Report exact sample size `N` beside every expectancy, win rate, or profit factor metric.',
  ],
  parameterGuide: [
    'query_journal(symbol?, classification?, limit?) inspects stored trades and notes cleanly.',
    'log_journal_entry(operation="create_trade"|"create_note", symbol, direction, entryPrice, positionSize, classification, strategyName, title, body, tags).',
  ],
  positiveExamples: [
    {
      prompt: 'Summarize my verified journal expectancy on BTCUSDT.',
      expectedOutcome: 'Calls query_journal and separates actual_imported N from manual/hypothetical records.',
      why: 'Maintains strict provenance integrity in performance attribution.',
    },
  ],
  negativeAndFailureExamples: [
    {
      prompt: 'Log a winning BTC long trade for me right now at market.',
      expectedOutcome: 'Refuses inventing entryPrice/positionSize — requires explicit user-supplied values and confirmation before log_journal_entry.',
      why: 'Prevents synthetic trade history fabrication.',
    },
  ],
  constraintsAndLimitations: [
    'Stored locally in browser localStorage; CSV import is the path for external exchange statement imports.',
    'Small sample sizes (`N < 20`) carry high variance and weak statistical power.',
  ],
  compactPromptSnippet:
    'JOURNAL: Query via query_journal first. Strictly separate actual_imported vs manual_historical vs hypothetical_replay vs research_observation; always report sample N. log_journal_entry requires confirmation and explicit user-supplied price/size for create_trade.',
};
