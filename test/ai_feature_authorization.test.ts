import { describe, it } from 'node:test';
import assert from 'node:assert';
import { assertAIFeatureAuthorized } from '../server/platform/ai/featureAuthorization.ts';

describe('AI feature authorization', () => {
  it('keeps students inside learner-facing capabilities', () => {
    assert.doesNotThrow(() => assertAIFeatureAuthorized('STUDENT', 'student_tutor'));
    assert.doesNotThrow(() => assertAIFeatureAuthorized('STUDENT', 'content_explainer'));
    assert.throws(
      () => assertAIFeatureAuthorized('STUDENT', 'teacher_assistant'),
      /AI_FEATURE_FORBIDDEN/,
    );
    assert.throws(
      () => assertAIFeatureAuthorized('STUDENT', 'question_generator'),
      /AI_FEATURE_FORBIDDEN/,
    );
  });

  it('keeps parents inside parent and general advisory capabilities', () => {
    assert.doesNotThrow(() => assertAIFeatureAuthorized('PARENT', 'parent_assistant'));
    assert.doesNotThrow(() => assertAIFeatureAuthorized('PARENT', 'chat'));
    assert.throws(
      () => assertAIFeatureAuthorized('PARENT', 'lesson_planner'),
      /AI_FEATURE_FORBIDDEN/,
    );
  });

  it('allows teachers and organization admins to use educator capabilities', () => {
    for (const role of ['TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN'] as const) {
      assert.doesNotThrow(() => assertAIFeatureAuthorized(role, 'teacher_assistant'));
      assert.doesNotThrow(() => assertAIFeatureAuthorized(role, 'question_generator'));
      assert.doesNotThrow(() => assertAIFeatureAuthorized(role, 'lesson_planner'));
      assert.doesNotThrow(() => assertAIFeatureAuthorized(role, 'diagnostic_intervention'));
    }
  });

  it('fails closed for guest and pending identities', () => {
    assert.throws(() => assertAIFeatureAuthorized('GUEST', 'chat'), /AI_FEATURE_FORBIDDEN/);
    assert.throws(() => assertAIFeatureAuthorized('PENDING', 'chat'), /AI_FEATURE_FORBIDDEN/);
  });
});
