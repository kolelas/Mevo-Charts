/**
 * MEVO CHARTS — Batch 4.7B Universal Selective Feature Learning Retrieval Suite
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { retrieveFeatureLearningForTurn } from '../src/engine/ai/featureCapabilities/index.ts';

describe('Batch 4.7B — Selective Terminal Feature Learning Retrieval & Budget Control', () => {
  it('retrieves relevant compact learning across every terminal module within strict prompt budget', () => {
    const cases: Array<{
      prompt: string;
      primarySkillId?: string;
      expectedPkg: string;
    }> = [
      { prompt: 'Explain how Renko bricks differ from normal candlesticks.', expectedPkg: 'learn_chart_engine_and_series' },
      { prompt: 'Add EMA 20 and MACD and check RSI settings.', primarySkillId: 'technical_indicator_engineering', expectedPkg: 'learn_indicators_and_lifecycle' },
      { prompt: 'Draw a dashed cyan trendline connecting the swing lows.', primarySkillId: 'chart_visualization_rendering', expectedPkg: 'learn_drawings_and_geometry' },
      { prompt: 'Send a Telegram alert when BTC breaks 95000.', primarySkillId: 'alerts_monitoring', expectedPkg: 'learn_alerts_and_notifications' },
      { prompt: 'Run the Breakout & Expansion scanner template on 1h.', primarySkillId: 'market_scanner_discovery', expectedPkg: 'learn_scanner_and_discovery' },
      { prompt: 'Query my trading journal attribution and R-multiples.', primarySkillId: 'journal_research_attribution', expectedPkg: 'learn_journal_and_attribution' },
      { prompt: 'What is the BTCUSDT USD-M funding rate and next settlement?', primarySkillId: 'macro_calendar_fundamentals', expectedPkg: 'learn_calendar_and_fundamentals' },
      { prompt: 'Write a causal MEVO Script study without repainting.', primarySkillId: 'indicator_mevo_script_creation', expectedPkg: 'learn_script_studio_and_mevoscript' },
      { prompt: 'Evaluate out-of-sample walk-forward Sharpe in Quant Lab.', primarySkillId: 'strategy_research', expectedPkg: 'learn_quant_lab_and_statistics' },
      { prompt: 'Check the Intelligence Hub for saved BTC research packages.', expectedPkg: 'learn_knowledge_and_intelligence_hub' },
      { prompt: 'Float the scanner panel and open workspace settings.', primarySkillId: 'workspace_settings_docking', expectedPkg: 'learn_workspace_settings_and_shortcuts' },
      { prompt: 'Connect to my broker and buy 1 BTC live.', primarySkillId: 'validation_quality_auditor', expectedPkg: 'learn_ai_operations_and_safety' },
      { prompt: 'Make it run twice as fast.', primarySkillId: 'market_replay_intelligence', expectedPkg: 'learn_replay_ui_controls_and_shortcuts' },
      { prompt: 'Show my saved replay sessions.', primarySkillId: 'market_replay_intelligence', expectedPkg: 'learn_replay_sessions_and_storage' },
      { prompt: 'Are any indicators still warming up in historical replay?', primarySkillId: 'market_replay_intelligence', expectedPkg: 'learn_replay_engine_and_integrity' },
    ];

    for (const c of cases) {
      const res = retrieveFeatureLearningForTurn({
        prompt: c.prompt,
        primarySkillId: c.primarySkillId,
        maxChars: 520,
      });
      assert.ok(
        res.selectedPackages.some((p) => p.id === c.expectedPkg),
        `Prompt "${c.prompt}" expected package ${c.expectedPkg}, got [${res.selectedPackages.map((p) => p.id).join(', ')}]`
      );
      assert.ok(res.promptBlock.length > 0 && res.promptBlock.length <= 520);
      assert.ok(res.selectedPackages.length <= 2);
      assert.ok(res.promptBlock.includes('does NOT authorize unapproved mutations'));
    }
  });

  it('supports follow-up conversation context disambiguation and emits 0 chars on casual greetings', () => {
    for (const casual of ['Hello!', 'thanks', 'Got it.', '   ']) {
      const empty = retrieveFeatureLearningForTurn({ prompt: casual, maxChars: 520 });
      assert.equal(empty.selectedPackages.length, 0);
      assert.equal(empty.promptBlock, '');
    }

    const followUp = retrieveFeatureLearningForTurn({
      prompt: 'Do the second one instead.',
      primarySkillId: 'alerts_monitoring',
      conversationContextTerms: ['user asked to pause price alert on BTCUSDT'],
      maxChars: 520,
    });
    assert.ok(followUp.selectedPackages.some((p) => p.id === 'learn_alerts_and_notifications'));
    assert.ok(followUp.promptBlock.length <= 520);
  });
});
