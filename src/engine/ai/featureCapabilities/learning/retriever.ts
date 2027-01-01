/**
 * MEVO CHARTS AI — Universal Selective Feature Learning Retriever
 *
 * Pure `.ts` module (Node 22 native ESM compatible) uniting all modular terminal
 * learning packages across Charting, Indicators, Drawings, Alerts, Scanner,
 * Journal, Calendar/Fundamentals, Script Studio, Quant Lab, Knowledge/Hub,
 * Workspace/Settings/Shortcuts, Replay, and AI Safety/Capabilities.
 *
 * Strict prompt budget + selective relevance rules:
 * - Zero leakage on irrelevant greetings / chitchat turns
 * - Only top 1-2 relevant module packages injected within `maxChars`
 * - Explicitly labeled grounding-only (never grants mutation authorization)
 */

import type { FeatureCapabilityDefinition, FeatureLearningPackage } from '../types.ts';
import { AI_OPERATIONS_SAFETY_LEARNING_PACKAGE } from './aiOperationsLearning.ts';
import { ALERTS_LEARNING_PACKAGE } from './alertsLearning.ts';
import { CALENDAR_FUNDAMENTALS_LEARNING_PACKAGE } from './calendarFundamentalsLearning.ts';
import { CHART_LEARNING_PACKAGE } from './chartLearning.ts';
import { DRAWING_LEARNING_PACKAGE } from './drawingLearning.ts';
import { INDICATOR_LEARNING_PACKAGE } from './indicatorLearning.ts';
import { JOURNAL_LEARNING_PACKAGE } from './journalLearning.ts';
import { KNOWLEDGE_INTELLIGENCE_LEARNING_PACKAGE } from './knowledgeIntelligenceLearning.ts';
import { QUANT_LAB_LEARNING_PACKAGE } from './quantLabLearning.ts';
import { REPLAY_LEARNING_PACKAGES } from './replayLearning.ts';
import { SCANNER_LEARNING_PACKAGE } from './scannerLearning.ts';
import { SCRIPT_STUDIO_LEARNING_PACKAGE } from './scriptStudioLearning.ts';
import { WORKSPACE_SETTINGS_LEARNING_PACKAGE } from './workspaceSettingsLearning.ts';

export const ALL_TERMINAL_LEARNING_PACKAGES: readonly FeatureLearningPackage[] = [
  ...REPLAY_LEARNING_PACKAGES,
  CHART_LEARNING_PACKAGE,
  INDICATOR_LEARNING_PACKAGE,
  DRAWING_LEARNING_PACKAGE,
  ALERTS_LEARNING_PACKAGE,
  SCANNER_LEARNING_PACKAGE,
  JOURNAL_LEARNING_PACKAGE,
  CALENDAR_FUNDAMENTALS_LEARNING_PACKAGE,
  SCRIPT_STUDIO_LEARNING_PACKAGE,
  QUANT_LAB_LEARNING_PACKAGE,
  KNOWLEDGE_INTELLIGENCE_LEARNING_PACKAGE,
  WORKSPACE_SETTINGS_LEARNING_PACKAGE,
  AI_OPERATIONS_SAFETY_LEARNING_PACKAGE,
];

const GREETING_OR_CHITCHAT_RE =
  /^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|thanks|thank\s+you|ok|okay|cool|got\s+it|how\s+are\s+you)[!.\s?]*$/i;

export interface RetrieveFeatureLearningParams {
  prompt: string;
  primarySkillId?: string;
  supportingSkillIds?: readonly string[];
  moduleHint?: string;
  conversationContextTerms?: readonly string[];
  packages?: readonly FeatureLearningPackage[];
  features?: readonly FeatureCapabilityDefinition[];
  maxChars?: number;
}

export interface RetrieveFeatureLearningResult {
  selectedPackages: FeatureLearningPackage[];
  promptBlock: string;
  matchedModuleIds: string[];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesKeyword(haystack: string, keyword: string): boolean {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return false;
  if (kw.endsWith(' ')) {
    const trimmed = kw.trim();
    return new RegExp(`\\b${escapeRegExp(trimmed)}\\b`, 'i').test(haystack);
  }
  if (/^[a-z0-9_/-]+$/i.test(kw) && kw.length <= 5) {
    return new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(haystack);
  }
  return haystack.includes(kw);
}

export function retrieveFeatureLearningForTurn(
  params: RetrieveFeatureLearningParams
): RetrieveFeatureLearningResult {
  const packages = params.packages ?? ALL_TERMINAL_LEARNING_PACKAGES;
  const maxChars = Math.max(0, params.maxChars ?? 560);
  const rawPrompt = params.prompt.trim();
  if (!rawPrompt || GREETING_OR_CHITCHAT_RE.test(rawPrompt) || maxChars === 0) {
    return { selectedPackages: [], promptBlock: '', matchedModuleIds: [] };
  }

  const contextJoined = (params.conversationContextTerms ?? []).join(' ').toLowerCase();
  const promptLower = rawPrompt.toLowerCase();
  const combinedHaystack = contextJoined ? `${promptLower} ${contextJoined}` : promptLower;
  const activeSkills = new Set<string>([
    ...(params.primarySkillId ? [params.primarySkillId] : []),
    ...(params.supportingSkillIds ?? []),
  ]);

  const featureKeywordBonusByPkg = new Map<string, number>();
  if (params.features) {
    for (const f of params.features) {
      if (!f.learningPackageId) continue;
      if (promptLower.includes(f.name.toLowerCase())) {
        featureKeywordBonusByPkg.set(
          f.learningPackageId,
          (featureKeywordBonusByPkg.get(f.learningPackageId) ?? 0) + 3
        );
      }
    }
  }

  const scored: Array<{ pkg: FeatureLearningPackage; score: number }> = [];
  for (const pkg of packages) {
    let score = 0;

    // 1. Direct module hint
    if (params.moduleHint && params.moduleHint === pkg.moduleId) {
      score += 4;
    }

    // 2. Skill alignment (strongest for primarySkillId vs supportingSkillIds)
    const primaryAligned = Boolean(params.primarySkillId && pkg.skillIds.includes(params.primarySkillId as never));
    const supportAligned = pkg.skillIds.some((id) => activeSkills.has(id));
    if (primaryAligned) score += 3;
    else if (supportAligned) score += 1;

    // 3. Domain keyword hits in prompt (high weight) vs follow-up context terms
    let promptKwHits = 0;
    let contextKwHits = 0;
    for (const kw of pkg.triggerKeywords) {
      if (matchesKeyword(promptLower, kw)) {
        promptKwHits += 1;
      } else if (contextJoined && matchesKeyword(combinedHaystack, kw)) {
        contextKwHits += 1;
      }
    }
    score += promptKwHits * 3 + contextKwHits * 1.5;
    score += featureKeywordBonusByPkg.get(pkg.id) ?? 0;

    // Strict selective gate: must have either topical keyword relevance, explicit module hint,
    // or clear single-domain skill ownership (e.g. market_replay_intelligence on "Make it twice as fast").
    const singleDomainSkillActive =
      (params.primarySkillId === 'market_replay_intelligence' && pkg.moduleId === 'replay') ||
      (params.primarySkillId === 'alerts_monitoring' && pkg.moduleId === 'alerts') ||
      (params.primarySkillId === 'market_scanner_discovery' && pkg.moduleId === 'scanner') ||
      (params.primarySkillId === 'journal_research_attribution' && pkg.moduleId === 'journal') ||
      (params.primarySkillId === 'macro_calendar_fundamentals' && pkg.moduleId === 'calendar') ||
      (params.primarySkillId === 'indicator_mevo_script_creation' && pkg.moduleId === 'script_studio') ||
      (params.primarySkillId === 'workspace_settings_docking' && pkg.moduleId === 'workspace');

    if (
      promptKwHits > 0 ||
      (contextKwHits > 0 && supportAligned) ||
      (params.moduleHint && params.moduleHint === pkg.moduleId) ||
      (singleDomainSkillActive && score >= 3)
    ) {
      // Avoid dragging learn_ai_operations_and_safety onto normal turns unless explicit safety/broker cues hit
      if (
        pkg.id === 'learn_ai_operations_and_safety' &&
        promptKwHits === 0 &&
        params.moduleHint !== 'ai_tools'
      ) {
        continue;
      }
      // Avoid loading replay_sessions package onto general replay turns without session keywords
      if (pkg.id === 'learn_replay_sessions_and_storage' && promptKwHits === 0 && contextKwHits === 0) {
        continue;
      }
      scored.push({ pkg, score });
    }
  }

  const header =
    'RELEVANT FEATURE CAPABILITY LEARNING (grounding only — does NOT authorize unapproved mutations):';
  scored.sort((a, b) => b.score - a.score);

  const selectedPackages: FeatureLearningPackage[] = [];
  const lines: string[] = [];
  let usedChars = header.length + 1;

  for (const item of scored) {
    if (selectedPackages.length >= 2) break;
    const snippet = `- [${item.pkg.title}] ${item.pkg.compactPromptSnippet}`;
    if (usedChars + snippet.length + 1 <= maxChars) {
      selectedPackages.push(item.pkg);
      lines.push(snippet);
      usedChars += snippet.length + 1;
    } else if (selectedPackages.length === 0 && maxChars > header.length + 32) {
      const remaining = maxChars - usedChars - 1;
      selectedPackages.push(item.pkg);
      lines.push(snippet.slice(0, remaining));
      break;
    }
  }

  const promptBlock =
    selectedPackages.length > 0
      ? `${header}\n${lines.join('\n')}`.slice(0, maxChars)
      : '';

  return {
    selectedPackages,
    promptBlock,
    matchedModuleIds: Array.from(new Set(selectedPackages.map((p) => p.moduleId))),
  };
}

/**
 * Backward-compatible alias used by Batch 4.7 tests & server handlers.
 */
export function selectRelevantFeatureLearning(params: {
  prompt: string;
  primarySkillId?: string;
  supportingSkillIds?: readonly string[];
  moduleHint?: string;
  conversationContextTerms?: readonly string[];
  packages?: readonly FeatureLearningPackage[];
  maxChars?: number;
}): {
  selectedPackages: FeatureLearningPackage[];
  promptBlock: string;
} {
  const result = retrieveFeatureLearningForTurn(params);
  return {
    selectedPackages: result.selectedPackages,
    promptBlock: result.promptBlock,
  };
}
