/**
 * MEVO CHARTS — Batch 4.7B Universal Feature Learning Coverage & Structural Quality Suite
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MEVO_FEATURE_CAPABILITIES,
  MEVO_FEATURE_LEARNING_PACKAGES,
  assertFeatureAiReady,
  validateFeatureCapabilities,
} from '../src/engine/ai/featureCapabilities/index.ts';
import { KNOWLEDGE_SOURCE_MAP } from '../src/engine/knowledge/sources.ts';
import { MEVO_AI_SKILL_MAP } from '../src/engine/ai/skills/registry.ts';

describe('Batch 4.7B — Universal Feature Learning Coverage & Package Integrity', () => {
  it('ensures every supported capability belongs to a complete learning package with bidirectional linkage', () => {
    const pkgById = new Map(MEVO_FEATURE_LEARNING_PACKAGES.map((p) => [p.id, p]));
    const validation = validateFeatureCapabilities(MEVO_FEATURE_CAPABILITIES, {
      learningPackages: MEVO_FEATURE_LEARNING_PACKAGES,
    });

    assert.equal(validation.ok, true, validation.errors.map((e) => e.message).join('\n'));
    assert.equal(validation.errors.length, 0);

    const supported = MEVO_FEATURE_CAPABILITIES.filter((f) => f.isSupported);
    assert.equal(supported.length, 103);

    for (const f of supported) {
      assert.ok(f.learningPackageId, `${f.id} missing learningPackageId`);
      const pkg = pkgById.get(f.learningPackageId!);
      assert.ok(pkg, `Package ${f.learningPackageId} missing for ${f.id}`);
      assert.ok(pkg.featureIds.includes(f.id), `Package ${pkg.id} missing bidirectional backlink for ${f.id}`);

      const gate = assertFeatureAiReady(f, { learningPackages: MEVO_FEATURE_LEARNING_PACKAGES });
      assert.equal(gate.ready, true, `Feature ${f.id} blocked by AI readiness gate: ${gate.blockingReasons.join('; ')}`);
    }

    for (const pkg of MEVO_FEATURE_LEARNING_PACKAGES) {
      assert.ok(pkg.title.length > 5);
      assert.ok(pkg.summary.length > 20);
      assert.ok(pkg.workflowChecklist.length >= 2, `${pkg.id} missing rich workflowChecklist`);
      assert.ok(pkg.positiveExamples.length >= 1, `${pkg.id} missing positiveExamples`);
      assert.ok(pkg.negativeAndFailureExamples.length >= 1, `${pkg.id} missing negativeAndFailureExamples`);
      assert.ok(pkg.constraintsAndLimitations.length >= 1, `${pkg.id} missing constraintsAndLimitations`);
      assert.ok(pkg.compactPromptSnippet.length >= 60 && pkg.compactPromptSnippet.length <= 430);
      for (const sk of pkg.skillIds) {
        assert.ok(MEVO_AI_SKILL_MAP[sk], `Package ${pkg.id} references unknown skill ${sk}`);
      }
      for (const rid of pkg.learningResourceIds) {
        assert.ok(KNOWLEDGE_SOURCE_MAP[rid], `Package ${pkg.id} references unknown knowledge source ${rid}`);
      }
    }
  });
});
