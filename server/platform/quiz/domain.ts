import type { AnswerBatchInput, AnswerValue, AuthorQuestion, DraftInput, ReviewInput } from '../../../shared/quizContracts.ts';
import { QuizError, type PublishedQuiz, type SubmissionScore } from './types.ts';

const invalid = (): never => { throw new QuizError('INVALID_QUIZ_INPUT'); };
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !keys.includes(key))) return invalid();
  return row;
}
function revision(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid();
}
function id(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : invalid();
}
function text(value: unknown, max: number): string {
  return typeof value === 'string' && value.trim().length > 0 && Array.from(value).length <= max ? value : invalid();
}
/** Validate decimal precision before conversion; multiplication alone rejects valid 0.29. */
export function scoreCents(value: unknown, allowZero = true): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 9999.99) return invalid();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return invalid();
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return (allowZero || cents > 0) ? cents : invalid();
}
function unique(values: readonly string[]): void {
  if (new Set(values).size !== values.length) invalid();
}
export function validateDraft(input: unknown, maxScore: number): DraftInput {
  const row = object(input, ['expectedDraftRevision', 'questions']);
  const expectedDraftRevision = revision(row.expectedDraftRevision);
  if (!Array.isArray(row.questions) || row.questions.length < 1 || row.questions.length > 100) return invalid();
  const questions = row.questions.map((value, position): AuthorQuestion => {
    const base = ['id', 'kind', 'position', 'prompt', 'points'];
    const kind = object(value, [...base, 'options', 'correctOptionId', 'correctAnswer']).kind;
    const q = object(value, kind === 'MCQ' ? [...base, 'options', 'correctOptionId'] : kind === 'TRUE_FALSE' ? [...base, 'correctAnswer'] : base);
    if (q.position !== position) return invalid();
    const common = { id: id(q.id), position, prompt: text(q.prompt, 2000), points: scoreCents(q.points, false) / 100 };
    if (kind === 'SHORT_ANSWER') return { ...common, kind };
    if (kind === 'TRUE_FALSE') {
      if (typeof q.correctAnswer !== 'boolean') return invalid();
      return { ...common, kind, correctAnswer: q.correctAnswer };
    }
    if (kind !== 'MCQ' || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) return invalid();
    const options = q.options.map(value => {
      const option = object(value, ['id', 'text']);
      return { id: id(option.id), text: text(option.text, 500) };
    });
    unique(options.map(option => option.id));
    const correctOptionId = id(q.correctOptionId);
    if (!options.some(option => option.id === correctOptionId)) return invalid();
    return { ...common, kind, options, correctOptionId };
  });
  unique(questions.map(q => q.id));
  if (questions.reduce((sum, q) => sum + scoreCents(q.points, false), 0) !== scoreCents(maxScore, false)) return invalid();
  return { expectedDraftRevision, questions };
}
function answerValue(value: unknown, q: AuthorQuestion): AnswerValue {
  if (value === null) return null;
  if (q.kind === 'TRUE_FALSE') return typeof value === 'boolean' ? value : invalid();
  if (typeof value !== 'string') return invalid();
  if (q.kind === 'MCQ') return q.options.some(option => option.id === value) ? value : invalid();
  return Array.from(value).length <= 10000 ? value : invalid();
}
export function validateAnswers(input: unknown, quiz: PublishedQuiz): AnswerBatchInput {
  const row = object(input, ['expectedAnswerRevision', 'answers']);
  const expectedAnswerRevision = revision(row.expectedAnswerRevision);
  if (!Array.isArray(row.answers) || row.answers.length > quiz.questions.length) return invalid();
  const answers = row.answers.map(value => {
    const item = object(value, ['questionId', 'value']);
    const questionId = id(item.questionId);
    const question = quiz.questions.find(q => q.id === questionId);
    if (!question) return invalid();
    return { questionId, value: answerValue(item.value, question) };
  });
  unique(answers.map(item => item.questionId));
  return { expectedAnswerRevision, answers };
}
export function scoreSubmission(quiz: PublishedQuiz, answers: ReadonlyMap<string, AnswerValue>): SubmissionScore {
  validateAnswers({ expectedAnswerRevision: 0, answers: Array.from(answers, ([questionId, value]) => ({ questionId, value })) }, quiz);
  let objectiveCents = 0;
  const automaticQuestionCents: Record<string, number> = Object.create(null);
  const requiredManualIds: string[] = [];
  for (const q of quiz.questions) {
    const value = answers.get(q.id) ?? null;
    if (q.kind === 'SHORT_ANSWER' && typeof value === 'string' && value.trim()) {
      requiredManualIds.push(q.id);
      continue;
    }
    const correct = q.kind === 'MCQ' ? value === q.correctOptionId : q.kind === 'TRUE_FALSE' ? value === q.correctAnswer : false;
    const cents = correct ? scoreCents(q.points, false) : 0;
    automaticQuestionCents[q.id] = cents;
    objectiveCents += cents;
  }
  return { objectiveCents, automaticQuestionCents, requiredManualIds, ...(requiredManualIds.length ? {} : { finalCents: objectiveCents }) };
}
export function validateReview(input: unknown, quiz: PublishedQuiz, requiredIds: readonly string[]): ReviewInput {
  const row = object(input, ['expectedReviewRevision', 'finalize', 'marks']);
  const expectedReviewRevision = revision(row.expectedReviewRevision);
  if (typeof row.finalize !== 'boolean' || !Array.isArray(row.marks) || row.marks.length > requiredIds.length) return invalid();
  unique(requiredIds);
  const marks = row.marks.map(value => {
    const mark = object(value, ['questionId', 'score']);
    const questionId = id(mark.questionId);
    const question = quiz.questions.find(q => q.id === questionId);
    if (!question || question.kind !== 'SHORT_ANSWER' || !requiredIds.includes(questionId)) return invalid();
    const cents = scoreCents(mark.score);
    if (cents > scoreCents(question.points, false)) return invalid();
    return { questionId, score: cents / 100 };
  });
  unique(marks.map(mark => mark.questionId));
  if (row.finalize && marks.length !== requiredIds.length) return invalid();
  return { expectedReviewRevision, finalize: row.finalize, marks };
}
