import type { AuthorQuestion } from '../../../../shared/quizContracts.ts';
import type { QuestionBankItemInput } from '../../services/quizApi.ts';

const invalid = (): never => { throw new Error('مقترحات الأسئلة غير صالحة. راجع المحتوى أو أعد التوليد.'); };
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
const text = (value: unknown, max: number): string =>
  typeof value === 'string' && value.trim() && Array.from(value).length <= max ? value.trim() : invalid();
const points = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 9999.99 && /^\d+(?:\.\d{1,2})?$/.test(String(value)) ? value : invalid();

/** Convert the current generation prompt's JSON contract; never infer an answer. */
export function parseQuestionSuggestions(value: unknown): QuestionBankItemInput[] {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'rawText' in value) value = value.rawText;
  if (typeof value === 'string') {
    if (value.length > 100_000) return invalid();
    let json = value.trim();
    const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(json);
    if (fence) json = fence[1];
    try { value = JSON.parse(json); } catch { return invalid(); }
  }
  const batch = object(value).questions;
  if (!Array.isArray(batch) || batch.length < 1 || batch.length > 10) return invalid();
  return batch.map(value => {
    const q = object(value);
    const common = { prompt: text(q.question, 2000), points: points(q.points === undefined ? 1 : q.points) };
    if (q.type === 'SHORT_ANSWER') return { ...common, kind: 'SHORT_ANSWER' };
    if (q.type === 'TRUE_FALSE') {
      if (typeof q.correctAnswer !== 'boolean') return invalid();
      return { ...common, kind: 'TRUE_FALSE', correctAnswer: q.correctAnswer };
    }
    if (q.type !== 'MULTIPLE_CHOICE' || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) return invalid();
    const options = q.options.map((value, index) => ({ id: `opt_${index + 1}`, text: text(value, 500) }));
    const answer = text(q.correctAnswer, 500);
    const matches = options.filter(option => option.text === answer);
    if (matches.length !== 1) return invalid();
    return { ...common, kind: 'MCQ', options, correctOptionId: matches[0].id };
  });
}

/** Revalidate teacher edits and send only the existing question-bank fields. */
export function reviewedQuestionInput(q: AuthorQuestion): QuestionBankItemInput {
  const common = { prompt: text(q.prompt, 2000), points: points(q.points) };
  if (q.kind === 'SHORT_ANSWER') return { ...common, kind: 'SHORT_ANSWER' };
  if (q.kind === 'TRUE_FALSE') {
    if (typeof q.correctAnswer !== 'boolean') return invalid();
    return { ...common, kind: 'TRUE_FALSE', correctAnswer: q.correctAnswer };
  }
  if (q.kind !== 'MCQ' || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) return invalid();
  const options = q.options.map(option => {
    if (typeof option.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(option.id)) return invalid();
    return { id: option.id, text: text(option.text, 500) };
  });
  if (new Set(options.map(option => option.id)).size !== options.length || !options.some(option => option.id === q.correctOptionId)) return invalid();
  return { ...common, kind: 'MCQ', options, correctOptionId: q.correctOptionId };
}
