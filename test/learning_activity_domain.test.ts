import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  parseLearningActivity,
  projectLearningActivity,
  publicLearningMetadata,
} from '../server/platform/content/learningActivity.ts';

const valid = {
  prompt: 'ما هي عاصمة سلطنة عمان؟',
  options: [
    { id: 'opt_1', text: 'مسقط' },
    { id: 'opt_2', text: 'صلالة' },
  ],
  correctAnswerId: 'opt_1',
  feedback: 'مسقط هي العاصمة والمركز السياسي والاقتصادي لسلطنة عمان.',
};

it('validates an optional immutable activity and projects only the public question', () => {
  assert.equal(parseLearningActivity(), undefined);
  assert.equal(parseLearningActivity(null), undefined);

  const activity = parseLearningActivity(valid);
  assert.ok(activity);
  assert.deepEqual(projectLearningActivity(activity), {
    prompt: valid.prompt,
    options: valid.options,
  });

  // Strict security check: answer key and feedback must NEVER be in public projection
  const serialized = JSON.stringify(projectLearningActivity(activity));
  assert.doesNotMatch(serialized, /correctAnswerId/);
  assert.doesNotMatch(serialized, /feedback/);
  assert.doesNotMatch(serialized, /المركز السياسي/);
});

it('rejects malformed activities, duplicate ids, unbound answer keys and out-of-bounds text', () => {
  const invalidCases = [
    {},
    [],
    'string',
    123,
    { ...valid, prompt: '   ' },
    { ...valid, prompt: 'x'.repeat(501) },
    { ...valid, options: [valid.options[0]] }, // only 1 option (minimum is 2)
    { ...valid, options: Array(6).fill(valid.options[0]) }, // 6 options (maximum is 5)
    { ...valid, options: [valid.options[0], valid.options[0]] }, // duplicate option ids
    { ...valid, correctAnswerId: 'non_existent_opt' }, // unbound answer key
    { ...valid, feedback: '   ' }, // empty feedback
    { ...valid, feedback: 'x'.repeat(1001) }, // feedback too long
    { ...valid, options: [{ id: 'bad id with spaces', text: 'A' }, valid.options[1]] },
    { ...valid, options: [{ id: 'a', text: '' }, valid.options[1]] }, // empty option text
  ];

  for (const invalidInput of invalidCases) {
    assert.throws(
      () => parseLearningActivity(invalidInput),
      /INVALID_LEARNING_ACTIVITY/,
      `Expected input to fail: ${JSON.stringify(invalidInput)}`
    );
  }
});

it('strips private activity data from public metadata while preserving unrelated existing keys', () => {
  assert.equal(publicLearningMetadata(), undefined);
  const metadata = {
    sourceLabel: 'وزارة التربية',
    personalLearningActivity: valid,
    readingTimeMinutes: 5,
  };
  const sanitized = publicLearningMetadata(metadata);
  assert.ok(sanitized);
  assert.deepEqual(sanitized, {
    sourceLabel: 'وزارة التربية',
    readingTimeMinutes: 5,
  });
  assert.equal(Object.hasOwn(sanitized, 'personalLearningActivity'), false);
  assert.doesNotMatch(JSON.stringify(sanitized), /correctAnswerId/);
  assert.doesNotMatch(JSON.stringify(sanitized), /مسقط/);
});
