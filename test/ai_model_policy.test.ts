import { describe, it } from 'node:test';
import assert from 'node:assert';
import { profileForAIFeature } from '../server/platform/ai/gateway/modelPolicy';

describe('Rtiqa AI feature model policy', () => {
  it('uses fast models for routine summarization', () => {
    assert.strictEqual(profileForAIFeature('lesson_summary'), 'FAST');
  });

  it('uses balanced models for conversational learning', () => {
    assert.strictEqual(profileForAIFeature('chat'), 'BALANCED');
    assert.strictEqual(profileForAIFeature('student_tutor'), 'BALANCED');
    assert.strictEqual(profileForAIFeature('content_explainer'), 'BALANCED');
    assert.strictEqual(profileForAIFeature('parent_assistant'), 'BALANCED');
    assert.strictEqual(profileForAIFeature('feedback_generator'), 'BALANCED');
  });

  it('uses reasoning models for complex authoring and intervention tasks', () => {
    assert.strictEqual(profileForAIFeature('teacher_assistant'), 'REASONING');
    assert.strictEqual(profileForAIFeature('question_generator'), 'REASONING');
    assert.strictEqual(profileForAIFeature('learning_recommendations'), 'REASONING');
    assert.strictEqual(profileForAIFeature('lesson_planner'), 'REASONING');
    assert.strictEqual(profileForAIFeature('quiz_generator'), 'REASONING');
    assert.strictEqual(profileForAIFeature('diagnostic_intervention'), 'REASONING');
  });
});
