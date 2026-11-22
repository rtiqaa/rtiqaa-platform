import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuestionSuggestions, reviewedQuestionInput } from '../src/platform/components/quiz/aiQuestionSuggestions.ts';

const mcq = { type: 'MULTIPLE_CHOICE', question: ' ما حالة الماء؟ ', options: [' سائل ', 'غاز'], correctAnswer: 'سائل' };

describe('AI-generated question suggestions', () => {
  it('converts the generator contract into editable bank inputs with stable answer IDs', () => {
    assert.deepEqual(parseQuestionSuggestions({ questions: [mcq, { type: 'SHORT_ANSWER', question: 'اشرح التبخر', sampleAnswer: 'نموذج' }, { type: 'TRUE_FALSE', question: 'الماء سائل', correctAnswer: false }] }), [
      { kind: 'MCQ', prompt: 'ما حالة الماء؟', points: 1, options: [{ id: 'opt_1', text: 'سائل' }, { id: 'opt_2', text: 'غاز' }], correctOptionId: 'opt_1' },
      { kind: 'SHORT_ANSWER', prompt: 'اشرح التبخر', points: 1 },
      { kind: 'TRUE_FALSE', prompt: 'الماء سائل', points: 1, correctAnswer: false },
    ]);
  });

  it('accepts only complete JSON documents and anchored JSON fences from the rawText fallback', () => {
    const json = JSON.stringify({ questions: [mcq] });
    assert.equal(parseQuestionSuggestions({ rawText: '```json\n' + json + '\n```' }).length, 1);
    assert.equal(parseQuestionSuggestions(json).length, 1);
    for (const value of ['prose ' + json, '{broken', { rawText: 'No questions available' }]) assert.throws(() => parseQuestionSuggestions(value));
  });

  it('rejects ambiguous or missing MCQ answers instead of guessing', () => {
    for (const question of [
      { ...mcq, correctAnswer: 0 }, { ...mcq, correctAnswer: 'unknown' },
      { ...mcq, options: ['سائل', ' سائل '] }, { ...mcq, options: ['سائل'] },
      { ...mcq, options: ['سائل', ''] },
    ]) assert.throws(() => parseQuestionSuggestions({ questions: [question] }));
  });

  it('rejects invalid batches, unsupported kinds, oversized content and coerced values', () => {
    for (const value of [null, {}, { questions: [] }, { questions: Array(11).fill(mcq) },
      { questions: [{ ...mcq, type: 'ESSAY' }] }, { questions: [{ ...mcq, question: 'x'.repeat(2001) }] },
      { questions: [{ ...mcq, points: '2' }] }, { questions: [{ ...mcq, points: 0.001 }] },
      { questions: [{ ...mcq, options: Array(7).fill('choice') }] },
      { questions: [{ ...mcq, options: ['سائل', 'x'.repeat(501)] }] },
      { questions: [{ ...mcq, points: Infinity }] }, ' '.repeat(100_001),
      { questions: [{ type: 'TRUE_FALSE', question: 'صحيح؟', correctAnswer: 'false' }] },
    ]) assert.throws(() => parseQuestionSuggestions(value));
  });

  it('validates edited questions before save and strips author-only identity/position', () => {
    const q = { id: 'preview', position: 0, kind: 'MCQ' as const, prompt: 'Edited', points: 0.29, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correctOptionId: 'b' };
    assert.deepEqual(reviewedQuestionInput(q), { kind: 'MCQ', prompt: 'Edited', points: 0.29, options: q.options, correctOptionId: 'b' });
    for (const changed of [{ ...q, prompt: '' }, { ...q, points: 0 }, { ...q, correctOptionId: 'gone' }, { ...q, options: [{ id: 'a', text: 'A' }, { id: 'a', text: 'B' }] }]) assert.throws(() => reviewedQuestionInput(changed));
  });
});
