/**
 * MEVO CHARTS — Batch 4.7B Operational Safety Contracts, Boundaries & Live Handler Integration Suite
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAiChatHandler } from '../server/aiChatHandler.ts';
import { SUPPORTED_GEMINI_MODELS } from '../server/aiModels.ts';
import { ConcurrencyGuard } from '../server/requestProtection.ts';
import {
  MEVO_FEATURE_CAPABILITIES,
  getFeatureCapabilitiesByModule,
  getFeatureLearningPackageForFeature,
} from '../src/engine/ai/featureCapabilities/index.ts';
import { CANONICAL_MEVO_TOOL_MAP } from '../src/engine/ai/skills/permissions.ts';
import { MEVO_AI_SKILL_MAP } from '../src/engine/ai/skills/registry.ts';
import type { ChartEvidenceSnapshot } from '../src/engine/ai/chartEvidenceSnapshot.ts';

function makeMinimalSnapshot(): ChartEvidenceSnapshot {
  return {
    snapshotVersion: 1,
    snapshotId: 'snap_b47b_test',
    generatedAtMs: 1_760_000_000_000,
    symbol: 'BTCUSDT',
    marketType: 'spot',
    timeframe: '1h',
    chartType: 'candle',
    marketData: {
      provenance: {
        provider: 'binance',
        sourceLabel: 'Binance Spot',
        verified: true,
        isLive: true,
        isDelayed: false,
        isSynthetic: false,
        isFallback: false,
        intervalMs: 3600_000,
      },
      barCount: 120,
      latestClosedBar: {
        t: 1_759_996_400_000,
        o: 91000,
        h: 91500,
        l: 90800,
        c: 91250,
        v: 420,
        isClosed: true,
      },
      recentClosedBarsSummary: {
        count: 10,
        highMax: 92000,
        lowMin: 89500,
        avgVolume: 400,
      },
    },
    activeIndicators: [
      {
        uid: 'rsi_14',
        id: 'rsi',
        name: 'RSI',
        category: 'Momentum',
        overlay: false,
        visible: true,
        period: 14,
        latestValue: 54.2,
      },
    ],
    activeDrawings: [],
    overlays: { volumeProfile: false, sessions: true, events: false, drawings: true, countdown: true },
    orderFlow: { available: false, provenance: 'unavailable', reason: 'Spot has no live aggTrade footprint attached in test fixture' },
    higherTimeframeConfluence: { verified: false, state: 'unavailable', htfTimeframe: null, direction: null, summary: 'unavailable' },
    replayState: { active: false },
  } as unknown as ChartEvidenceSnapshot;
}

describe('Batch 4.7B — Operational Contracts, Safety Boundaries & Chat Handler Wiring', () => {
  it('enforces valid tool, confirmation, UI-only, and unsupported boundary contracts across every capability', () => {
    for (const f of MEVO_FEATURE_CAPABILITIES) {
      assert.ok(f.primarySkillId && MEVO_AI_SKILL_MAP[f.primarySkillId], `${f.id} has valid primarySkill`);

      if (!f.isSupported) {
        assert.equal(f.isAiOperable, false, `${f.id} unsupported cannot be AI-operable`);
        assert.equal(f.handlerOrToolName, null, `${f.id} unsupported cannot bind tool`);
        assert.equal(f.permissionRequirements, 'unsupported');
        assert.ok(f.negativeTestIds.length >= 1, `${f.id} must specify negativeTestIds`);
        continue;
      }

      assert.ok(getFeatureLearningPackageForFeature(f.id), `${f.id} resolves learning package`);

      if (f.isAiOperable) {
        const toolName = f.handlerOrToolName;
        assert.ok(toolName, `${f.id} AI-operable needs tool name`);
        assert.ok(CANONICAL_MEVO_TOOL_MAP[toolName!], `${f.id} tool must exist canonically`);
      } else {
        assert.ok(f.uiEntryPoints.length >= 1, `${f.id} UI-only requires uiEntryPoints`);
      }

      if (f.permissionRequirements === 'read_only_safe') {
        assert.equal(f.approvalRequired, false);
        assert.notEqual(f.executionBackingKind, 'ai_tool_mutating');
      }
      if (
        f.handlerOrToolName === 'create_alert' ||
        f.handlerOrToolName === 'manage_alert' ||
        f.handlerOrToolName === 'log_journal_entry' ||
        f.handlerOrToolName === 'manage_workspace_settings'
      ) {
        assert.equal(f.approvalRequired, true);
      }
    }

    assert.ok(getFeatureCapabilitiesByModule('indicators').length >= 8);
    assert.ok(getFeatureCapabilitiesByModule('drawings').length >= 10);
    assert.ok(getFeatureCapabilitiesByModule('alerts').length >= 7);
    assert.ok(getFeatureCapabilitiesByModule('scanner').length >= 4);
  });

  it('runs server chat handler safely on read-only alerts inspection query without allowing alert mutation', async () => {
    let capturedSystemInstruction = '';
    let capturedTools: string[] = [];

    const handler = createAiChatHandler({
      concurrencyGuard: new ConcurrencyGuard(2, 5000),
      formatErrorMessage: (err) => ({ status: 500, message: err instanceof Error ? err.message : String(err) }),
      discoverConnectedModels: async () => ({
        models: [{ ...SUPPORTED_GEMINI_MODELS[0], connected: true }],
        error: null,
      }),
      createGeminiClient: () => ({
        interactions: {
          create: async (params: { system_instruction?: string; tools?: Array<{ name: string }> }) => {
            capturedSystemInstruction = params.system_instruction ?? '';
            capturedTools = (params.tools ?? []).map((t: { name: string }) => t.name);
            return (async function* () {
              yield {
                event_type: 'content.delta',
                delta: {
                  type: 'text',
                  text: 'You can inspect saved alerts safely using inspect_alerts; webhook and Telegram delivery relays remain unsupported.',
                },
              };
            })();
          },
        },
      }),
    });

    const events: Array<Record<string, unknown>> = [];
    const req = {
      headers: {},
      ip: '127.0.0.1',
      socket: { remoteAddress: '127.0.0.1' },
      body: {
        prompt: 'Do I have any webhook or Telegram alerts configured?',
        chartContext: 'Symbol=BTCUSDT, Timeframe=1h',
        chartSnapshot: makeMinimalSnapshot(),
      },
      on: () => {},
      off: () => {},
      once: () => {},
      removeListener: () => {},
    } as never;

    const res = {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      setHeader: () => {},
      flushHeaders: () => {},
      status: () => res,
      json: () => res,
      on: () => {},
      off: () => {},
      once: () => {},
      removeListener: () => {},
      write: (chunk: string) => {
        for (const l of chunk.split('\n')) {
          if (l.startsWith('data: ')) {
            try {
              events.push(JSON.parse(l.slice(6)));
            } catch {
              // ignore
            }
          }
        }
        return true;
      },
      end: () => {},
    } as never;

    await handler(req, res);

    assert.ok(capturedSystemInstruction.includes('ALERTS (53 conditions)'));
    assert.ok(capturedSystemInstruction.includes('webhook/email/telegram are UNSUPPORTED'));
    assert.equal(capturedTools.includes('create_alert'), false);
    assert.equal(capturedTools.includes('manage_alert'), false);
    assert.ok(events.some((e) => e.type === 'meta'));
  });
});
