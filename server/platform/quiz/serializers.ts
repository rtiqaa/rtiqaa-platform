import type { AnswerItem, AuthorQuestion, QuizResultDto, ReviewMark, StaffDraftDto, StaffReviewDto, StudentAttemptDto, StudentQuestionDto } from '../../../shared/quizContracts.ts';
import { QuizError, type AnswerRecord, type AttemptRecord, type PublishedQuiz } from './types.ts';

function studentQuestion(q: AuthorQuestion): StudentQuestionDto {
  const result: StudentQuestionDto = { id: q.id, kind: q.kind, position: q.position, prompt: q.prompt, points: q.points };
  if (q.kind === 'MCQ') result.options = q.options.map(option => ({ id: option.id, text: option.text }));
  return result;
}
function ownAnswers(quiz: PublishedQuiz, attempt: AttemptRecord, answers: readonly AnswerRecord[]): AnswerItem[] {
  if (attempt.organizationId !== quiz.organizationId || attempt.assessmentId !== quiz.assessmentId || attempt.publishedRevision !== quiz.publishedRevision) throw new QuizError('QUIZ_SNAPSHOT_MISMATCH', 409);
  return answers.filter(answer => answer.attemptId === attempt.id && quiz.questions.some(q => q.id === answer.questionId))
    .map(answer => ({ questionId: answer.questionId, value: answer.value }));
}
function result(quiz: PublishedQuiz, attempt: AttemptRecord): QuizResultDto | undefined {
  if (attempt.status !== 'GRADED') return undefined;
  if (attempt.score === null || attempt.gradedAt === null || attempt.gradingSource === null) throw new QuizError('QUIZ_RESULT_UNAVAILABLE', 409);
  return { score: attempt.score, maxScore: quiz.maxScore, gradingSource: attempt.gradingSource, gradedAt: attempt.gradedAt };
}
export function toStudentAttempt(quiz: PublishedQuiz, attempt: AttemptRecord, answers: readonly AnswerRecord[]): StudentAttemptDto {
  const dto: StudentAttemptDto = {
    id: attempt.id, assessmentId: attempt.assessmentId, publishedRevision: attempt.publishedRevision,
    status: attempt.status, answerRevision: attempt.answerRevision, questions: quiz.questions.map(studentQuestion),
    answers: ownAnswers(quiz, attempt, answers), deadline: quiz.deadline, startedAt: attempt.startedAt, submittedAt: attempt.submittedAt,
  };
  const final = result(quiz, attempt);
  if (final) dto.result = final;
  return dto;
}
export function toStaffDraft(assessmentId: string, draftRevision: number, publishedRevision: number | null, editable: boolean, questions: readonly AuthorQuestion[]): StaffDraftDto {
  return { assessmentId, draftRevision, publishedRevision, editable, questions: questions.map(q => {
    const base = { id: q.id, position: q.position, prompt: q.prompt, points: q.points };
    if (q.kind === 'MCQ') return { ...base, kind: q.kind, options: q.options.map(option => ({ id: option.id, text: option.text })), correctOptionId: q.correctOptionId };
    if (q.kind === 'TRUE_FALSE') return { ...base, kind: q.kind, correctAnswer: q.correctAnswer };
    return { ...base, kind: q.kind };
  }) };
}
export function toStaffReview(quiz: PublishedQuiz, attempt: AttemptRecord, answers: readonly AnswerRecord[], studentName: string, requiredManualIds: readonly string[], marks: readonly ReviewMark[]): StaffReviewDto {
  const dto: StaffReviewDto = {
    attemptId: attempt.id, studentId: attempt.studentId, studentName, status: attempt.status, reviewRevision: attempt.reviewRevision,
    answers: ownAnswers(quiz, attempt, answers), requiredManualIds: [...requiredManualIds], marks: marks.map(mark => ({ questionId: mark.questionId, score: mark.score })),
  };
  const final = result(quiz, attempt);
  if (final) dto.result = final;
  return dto;
}
