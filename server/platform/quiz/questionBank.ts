import { scoreCents } from './domain.ts';
import { QuizError } from './types.ts';

export type QuestionBankItemInput =
  | {
      kind: 'MCQ';
      prompt: string;
      points: number;
      options: Array<{ id: string; text: string }>;
      correctOptionId: string;
    }
  | {
      kind: 'TRUE_FALSE';
      prompt: string;
      points: number;
      correctAnswer: boolean;
    }
  | {
      kind: 'SHORT_ANSWER';
      prompt: string;
      points: number;
    };

export type NormalizedQuestionBankItem = QuestionBankItemInput;

const invalidQuestionBankInput = (): never => { throw new QuizError('INVALID_QUIZ_INPUT', 400); };

function requirePrompt(prompt: unknown): asserts prompt is string {
  if (typeof prompt !== 'string' || prompt.trim().length === 0 || Array.from(prompt).length > 2000) {
    invalidQuestionBankInput();
  }
}

function requirePoints(points: unknown): asserts points is number {
  try {
    scoreCents(points, false);
  } catch {
    invalidQuestionBankInput();
  }
}

function normalizeId(value: unknown): string {
  if (typeof value !== 'string') return invalidQuestionBankInput();
  const id = value.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return invalidQuestionBankInput();
  return id;
}

export function normalizeQuestionBankItem(input: QuestionBankItemInput): NormalizedQuestionBankItem {
  if (!input || typeof input !== 'object') return invalidQuestionBankInput();
  requirePrompt(input.prompt);
  requirePoints(input.points);

  if (input.kind === 'MCQ') {
    if (!Array.isArray(input.options) || input.options.length < 2 || input.options.length > 6) {
      return invalidQuestionBankInput();
    }
    const ids = new Set<string>();
    const options = input.options.map(option => {
      const id = normalizeId(option?.id);
      if (ids.has(id)) return invalidQuestionBankInput();
      ids.add(id);
      if (typeof option?.text !== 'string' || !option.text.trim() || Array.from(option.text).length > 500) {
        return invalidQuestionBankInput();
      }
      return { id, text: option.text.trim() };
    });
    const correctOptionId = normalizeId(input.correctOptionId);
    if (!ids.has(correctOptionId)) {
      return invalidQuestionBankInput();
    }
    return {
      kind: 'MCQ',
      prompt: input.prompt.trim(),
      points: input.points,
      options,
      correctOptionId,
    };
  }

  if (input.kind === 'TRUE_FALSE') {
    if (typeof input.correctAnswer !== 'boolean') {
      return invalidQuestionBankInput();
    }
    return {
      kind: 'TRUE_FALSE',
      prompt: input.prompt.trim(),
      points: input.points,
      correctAnswer: input.correctAnswer,
    };
  }

  if (input.kind === 'SHORT_ANSWER') {
    return {
      kind: 'SHORT_ANSWER',
      prompt: input.prompt.trim(),
      points: input.points,
    };
  }

  return invalidQuestionBankInput();
}

export function snapshotQuestionBankItem(item: NormalizedQuestionBankItem): NormalizedQuestionBankItem {
  if (item.kind === 'MCQ') {
    return {
      ...item,
      options: item.options.map(option => ({ ...option })),
    };
  }
  return { ...item };
}

export function assertQuestionBankRevision(currentRevision: number, expectedRevision: number): void {
  if (!Number.isSafeInteger(currentRevision) || currentRevision < 0 || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || currentRevision !== expectedRevision) {
    throw new QuizError('QUESTION_BANK_CHANGED', 409);
  }
}
