import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  normalizeQuestionBankItem,
  snapshotQuestionBankItem,
  assertQuestionBankRevision,
} from '../server/platform/quiz/questionBank.ts';

describe('question bank authoring contract', () => {
  it('normalizes a reusable MCQ using the existing quiz question shape', () => {
    const item = normalizeQuestionBankItem({
      kind: 'MCQ',
      prompt: '2 + 2 = ?',
      points: 1.25,
      options: [
        { id: 'a', text: '3' },
        { id: 'b', text: '4' },
      ],
      correctOptionId: 'b',
    });

    assert.equal(item.kind, 'MCQ');
    assert.equal(item.prompt, '2 + 2 = ?');
    assert.equal(item.points, 1.25);
    assert.equal(item.correctOptionId, 'b');
  });

  it('rejects malformed reusable questions instead of storing an invalid answer key', () => {
    assert.throws(() => normalizeQuestionBankItem({
      kind: 'MCQ',
      prompt: 'Broken question',
      points: 1,
      options: [{ id: 'a', text: 'Only option' }],
      correctOptionId: 'missing',
    }));
  });

  it('normalizes option identifiers before validating the MCQ answer key', () => {
    const item = normalizeQuestionBankItem({
      kind: 'MCQ',
      prompt: 'Whitespace-safe key',
      points: 1,
      options: [
        { id: ' a ', text: 'First' },
        { id: ' b ', text: 'Second' },
      ],
      correctOptionId: ' b ',
    });
    assert.equal(item.kind, 'MCQ');
    assert.equal(item.correctOptionId, 'b');
    assert.deepEqual(item.options.map(option => option.id), ['a', 'b']);
  });

  it('rejects duplicate option identifiers after normalization', () => {
    assert.throws(() => normalizeQuestionBankItem({
      kind: 'MCQ',
      prompt: 'Duplicate normalized ids',
      points: 1,
      options: [
        { id: 'a', text: 'First' },
        { id: ' a ', text: 'Second' },
      ],
      correctOptionId: 'a',
    }), (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'INVALID_QUIZ_INPUT');
      return true;
    });
  });

  it('uses the same two-decimal score precision as quiz authoring', () => {
    assert.doesNotThrow(() => normalizeQuestionBankItem({
      kind: 'SHORT_ANSWER',
      prompt: 'Two decimals',
      points: 0.01,
    }));
    assert.throws(() => normalizeQuestionBankItem({
      kind: 'SHORT_ANSWER',
      prompt: 'Too precise',
      points: 0.001,
    }));
  });

  it('creates an independent quiz snapshot that is not mutated by later bank edits', () => {
    const bankItem = normalizeQuestionBankItem({
      kind: 'TRUE_FALSE',
      prompt: 'The earth orbits the sun.',
      points: 1,
      correctAnswer: true,
    });
    const snapshot = snapshotQuestionBankItem(bankItem);

    bankItem.prompt = 'Edited bank wording';
    assert.equal(snapshot.prompt, 'The earth orbits the sun.');
    assert.notEqual(snapshot, bankItem);
  });

  it('deep-copies MCQ options when creating a quiz snapshot', () => {
    const bankItem = normalizeQuestionBankItem({
      kind: 'MCQ',
      prompt: 'Snapshot options',
      points: 1,
      options: [
        { id: 'a', text: 'First' },
        { id: 'b', text: 'Second' },
      ],
      correctOptionId: 'a',
    });
    const snapshot = snapshotQuestionBankItem(bankItem);
    assert.equal(snapshot.kind, 'MCQ');
    if (snapshot.kind !== 'MCQ' || bankItem.kind !== 'MCQ') throw new Error('expected MCQ');
    bankItem.options[0].text = 'Mutated';
    assert.equal(snapshot.options[0].text, 'First');
  });

  it('rejects stale optimistic revisions', () => {
    assert.doesNotThrow(() => assertQuestionBankRevision(4, 4));
    assert.throws(() => assertQuestionBankRevision(4, 3), (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'QUESTION_BANK_CHANGED');
      assert.equal((error as { httpStatus?: number }).httpStatus, 409);
      return true;
    });
  });
});