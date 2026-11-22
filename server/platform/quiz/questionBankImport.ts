import { randomUUID } from 'node:crypto';
import type { AuthorQuestion } from '../../../shared/quizContracts.ts';
import { quizAuthoring } from './authoring.ts';
import { questionBankStore } from './questionBankStore.ts';
import { QuizError, type QuizActor } from './types.ts';

function importedQuestionId(): string {
  return `q_${randomUUID().replaceAll('-', '')}`;
}

async function importQuestionBankItem(
  orgId: string,
  actor: QuizActor,
  assessmentId: string,
  itemId: string,
  expectedDraftRevision: number,
): Promise<AuthorQuestion> {
  if (!Number.isSafeInteger(expectedDraftRevision) || expectedDraftRevision < 0) {
    throw new QuizError('INVALID_DRAFT_REVISION', 400);
  }

  // getDraft is the existing source of truth for assessment tenant/teacher authorization
  // and published-quiz immutability. Check it before reading the staff-only bank item.
  const draft = await quizAuthoring.getDraft(orgId, actor, assessmentId);
  if (!draft.editable) {
    if (draft.publishedRevision !== null) throw new QuizError('QUIZ_PUBLISHED_IMMUTABLE', 409);
    throw new QuizError('QUIZ_PARENT_NOT_DRAFT', 409);
  }
  if (draft.draftRevision !== expectedDraftRevision) throw new QuizError('QUIZ_CHANGED', 409);

  // snapshot() is organization-scoped, rejects archived items, and deep-copies mutable options.
  const snapshot = await questionBankStore.snapshot(orgId, actor, itemId);
  const common = {
    id: importedQuestionId(),
    position: draft.questions.length,
    prompt: snapshot.prompt,
    points: snapshot.points,
  };
  if (snapshot.kind === 'MCQ') {
    return { ...common, kind: 'MCQ', options: snapshot.options, correctOptionId: snapshot.correctOptionId };
  }
  if (snapshot.kind === 'TRUE_FALSE') {
    return { ...common, kind: 'TRUE_FALSE', correctAnswer: snapshot.correctAnswer };
  }
  return { ...common, kind: 'SHORT_ANSWER' };
}

export const questionBankImport = { importQuestionBankItem };
