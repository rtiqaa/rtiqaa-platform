import assert from 'node:assert/strict';
import test from 'node:test';
import type { AnswerValue } from '../shared/quizContracts.ts';
import { validateDraft, validateAnswers, scoreSubmission, validateReview } from '../server/platform/quiz/domain.ts';

export const questions = [
  { id: 'mcq', kind: 'MCQ', position: 0, prompt: 'اختر', points: 2.5, options: [{ id: 'a', text: 'أ' }, { id: 'b', text: 'ب' }], correctOptionId: 'b' },
  { id: 'tf', kind: 'TRUE_FALSE', position: 1, prompt: 'صحيح؟', points: 0.5, correctAnswer: false },
  { id: 'short', kind: 'SHORT_ANSWER', position: 2, prompt: 'اشرح', points: 7 },
] as const;
export const quiz = { assessmentId: 'assessment', publishedRevision: 1, maxScore: 10, questions, deadline: null,
  organizationId: 'org', courseId: 'course', subjectId: 'subject', classroomId: 'class', termId: 'term', academicYearId: 'year' };
const draft = () => ({ expectedDraftRevision: 0, questions: structuredClone(questions) });
const invalid = (fn: () => unknown) => assert.throws(fn, (e: any) => e.code === 'INVALID_QUIZ_INPUT' && e.httpStatus === 400);

test('validates mixed draft and scores in integer hundredths', () => {
  assert.deepEqual(validateDraft(draft(), 10), draft());
  assert.equal(scoreSubmission(quiz, new Map<string, AnswerValue>([['mcq', 'b'], ['tf', false]])).finalCents, 300);
  assert.equal(scoreSubmission(quiz, new Map<string, AnswerValue>([['mcq', 'a'], ['tf', true], ['short', '  \n']])).finalCents, 0);
  const pending = scoreSubmission(quiz, new Map<string, AnswerValue>([['mcq', 'b'], ['short', 'شرح']]));
  assert.equal(pending.finalCents, undefined);
  assert.deepEqual(pending.requiredManualIds, ['short']);
  assert.equal(pending.objectiveCents, 250);
});

test('draft rejects unsupported fields, duplicate identifiers, positions and total mismatch', () => {
  invalid(() => validateDraft({ ...draft(), surprise: true }, 10));
  invalid(() => validateDraft(draft(), 9.99));
  for (const mutate of [
    (q: any[]) => { q[1].id = q[0].id; },
    (q: any[]) => { q[1].position = q[0].position; },
    (q: any[]) => { q[0].id = '../key'; },
    (q: any[]) => { q[0].options[1].id = 'a'; },
    (q: any[]) => { q[0].correctOptionId = 'missing'; },
    (q: any[]) => { q[1].correctAnswer = 'false'; },
    (q: any[]) => { q[2].correctAnswer = true; },
    (q: any[]) => { q[0].options[0].rubric = 'secret'; },
    (q: any[]) => { q[0].options = [q[0].options[0]]; },
    (q: any[]) => { q[0].options = Array.from({length: 7}, (_, i) => ({id: `o${i}`, text: 'x'})); },
  ]) { const input = draft(); mutate(input.questions as any); invalid(() => validateDraft(input, 10)); }
  invalid(() => validateDraft({ expectedDraftRevision: 0, questions: [] }, 10));
  invalid(() => validateDraft({ expectedDraftRevision: 0, questions: Array.from({length: 101}, (_, i) => ({id: `q${i}`, kind: 'SHORT_ANSWER', position: i, prompt: 'x', points: 1})) }, 101));
  for (const revision of [-1, 0.5, '0', Number.MAX_SAFE_INTEGER + 1]) invalid(() => validateDraft({...draft(), expectedDraftRevision: revision}, 10));
});

test('money boundaries are exact and never silently rounded or coerced', () => {
  for (const points of [0.01, 9999.99, 0.29]) {
    const input = {expectedDraftRevision: 0, questions: [{id: 'q', kind: 'SHORT_ANSWER', position: 0, prompt: 'x', points}]};
    assert.equal(validateDraft(input, points).questions[0].points, points);
  }
  for (const points of [0, -1, NaN, Infinity, '1', 0.001, 10000, 0.1 + 0.2]) {
    invalid(() => validateDraft({expectedDraftRevision: 0, questions: [{id:'q', kind:'SHORT_ANSWER', position:0, prompt:'x', points}]}, 10));
  }
});

test('text limits count Unicode code points', () => {
  const input = draft(); (input.questions[0] as any).prompt = '😀'.repeat(2000);
  (input.questions[0] as any).options[0].text = '😀'.repeat(500);
  assert.equal(validateDraft(input, 10).questions.length, 3);
  (input.questions[0] as any).prompt += '😀'; invalid(() => validateDraft(input, 10));
  const optionInput = draft(); (optionInput.questions[0] as any).options[0].text = '😀'.repeat(501);
  invalid(() => validateDraft(optionInput, 10));
  assert.equal(validateAnswers({expectedAnswerRevision:0,answers:[{questionId:'short',value:'😀'.repeat(10000)}]}, quiz).answers.length, 1);
  invalid(() => validateAnswers({expectedAnswerRevision:0,answers:[{questionId:'short',value:'😀'.repeat(10001)}]}, quiz));
});

test('answer batch rejects unknown questions, invalid values, duplicate answers and private fields atomically', () => {
  const good = { expectedAnswerRevision: 2, answers: [{questionId:'mcq',value:'a'},{questionId:'tf',value:false},{questionId:'short',value:null}] };
  assert.deepEqual(validateAnswers(good, quiz), good);
  for (const answer of [{questionId:'foreign',value:null},{questionId:'mcq',value:'unknown'},{questionId:'tf',value:'false'},
    {questionId:'short',value:42},{questionId:'tf',value:false,correctAnswer:true}]) {
    invalid(() => validateAnswers({expectedAnswerRevision:0,answers:[good.answers[0],answer]},quiz));
  }
  invalid(() => validateAnswers({...good, answers:[good.answers[0], good.answers[0]]},quiz));
  invalid(() => validateAnswers({...good, score:10}, quiz));
});

test('review accepts only required short answers and rejects the entire invalid marks batch', () => {
  const good = {expectedReviewRevision:0,finalize:true,marks:[{questionId:'short',score:6.25}]};
  assert.deepEqual(validateReview(good,quiz,['short']),good);
  assert.deepEqual(validateReview({...good,finalize:false,marks:[]},quiz,['short']).marks,[]);
  for (const score of [-0.01, 7.01, 0.001, NaN, Infinity, '1']) invalid(() => validateReview({...good, marks:[{questionId:'short',score}]},quiz,['short']));
  for (const id of ['mcq','tf','foreign']) invalid(() => validateReview({...good,marks:[{questionId:id,score:0}]},quiz,['short']));
  invalid(() => validateReview(good,quiz,[]));
  invalid(() => validateReview({...good,marks:[good.marks[0],good.marks[0]]},quiz,['short']));
  invalid(() => validateReview({...good,marks:[]},quiz,['short']));
  invalid(() => validateReview({...good,total:10},quiz,['short']));
});
