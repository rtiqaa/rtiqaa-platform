import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseLearningActivity, projectLearningActivity, publicLearningMetadata } from '../server/platform/learning/learningActivity.ts';

const valid = { prompt: 'Which plan can you check?', options: [{ id: 'a', text: 'Learn everything' }, { id: 'b', text: 'Solve three problems today' }], correctAnswerId: 'b', feedback: 'A specific task gives you something observable to check.' };

it('validates an optional immutable activity and projects only the public question', () => {
  const missing: unknown = undefined;
  assert.ok(parseLearningActivity(missing) === undefined);
  const activity = parseLearningActivity(valid);
  assert.ok(activity);
  assert.deepEqual(projectLearningActivity(activity), { prompt: valid.prompt, options: valid.options });
  assert.doesNotMatch(JSON.stringify(projectLearningActivity(activity)), /correctAnswerId|feedback/);
  assert.notEqual(activity.options, valid.options);
});

it('rejects malformed activities, duplicate ids, unbound answer keys and out-of-bounds text', () => {
  for (const input of [null, [], {}, { ...valid, prompt: ' ' }, { ...valid, options: [valid.options[0]] },
    { ...valid, options: Array(6).fill(valid.options[0]) }, { ...valid, options: [valid.options[0], valid.options[0]] },
    { ...valid, correctAnswerId: 'foreign-option' }, { ...valid, feedback: '' },
    { ...valid, prompt: 'x'.repeat(501) }, { ...valid, feedback: 'x'.repeat(1001) },
    { ...valid, options: [{ id: '../a', text: 'A' }, valid.options[1]] },
    { ...valid, options: [{ id: 'a', text: {} }, valid.options[1]] },
  ]) assert.throws(() => parseLearningActivity(input), /INVALID_LEARNING_ACTIVITY/);
});

it('strips private activity data from public metadata while preserving unrelated existing keys', () => {
  assert.ok(publicLearningMetadata() === undefined);
  const metadata = { sourceLabel: 'Original', personalLearningActivity: valid };
  assert.deepEqual(publicLearningMetadata(metadata), { sourceLabel: 'Original' });
  assert.ok(Object.hasOwn(metadata, 'personalLearningActivity'));
  assert.doesNotMatch(JSON.stringify(publicLearningMetadata(metadata)), /correctAnswerId|observable/);
});
