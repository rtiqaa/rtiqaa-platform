export type QuestionKind = 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER';
export type AttemptStatus = 'IN_PROGRESS' | 'NEEDS_REVIEW' | 'GRADED';
export type AnswerValue = string | boolean | null;
export interface QuestionOption { id: string; text: string }
interface QuestionBase { id: string; kind: QuestionKind; position: number; prompt: string; points: number }
export type AuthorQuestion =
  | (QuestionBase & { kind: 'MCQ'; options: readonly QuestionOption[]; correctOptionId: string })
  | (QuestionBase & { kind: 'TRUE_FALSE'; correctAnswer: boolean })
  | (QuestionBase & { kind: 'SHORT_ANSWER' });
export interface DraftInput { expectedDraftRevision: number; questions: AuthorQuestion[] }
export interface AnswerItem { questionId: string; value: AnswerValue }
export interface AnswerBatchInput { expectedAnswerRevision: number; answers: AnswerItem[] }
export interface ReviewMark { questionId: string; score: number }
export interface ReviewInput { expectedReviewRevision: number; finalize: boolean; marks: ReviewMark[] }
export interface StudentQuestionDto extends QuestionBase { options?: QuestionOption[] }
export interface QuizResultDto { score: number; maxScore: number; gradingSource: 'QUIZ_AUTO' | 'QUIZ_REVIEW'; gradedAt: string }
export interface StudentAttemptDto {
  id: string; assessmentId: string; publishedRevision: number; status: AttemptStatus; answerRevision: number;
  questions: StudentQuestionDto[]; answers: AnswerItem[]; deadline: string | null; startedAt: string;
  submittedAt: string | null; result?: QuizResultDto;
}
export interface StaffDraftDto { assessmentId: string; draftRevision: number; publishedRevision: number | null; editable: boolean; questions: AuthorQuestion[] }
export interface StaffReviewDto {
  attemptId: string; studentId: string; studentName: string; status: AttemptStatus; reviewRevision: number;
  answers: AnswerItem[]; requiredManualIds: string[]; marks: ReviewMark[]; result?: QuizResultDto;
}
export interface QuizCapabilitiesDto { schemaReady: boolean; canAuthor: boolean; canStart: boolean; canResume: boolean }

export interface QuizPage<T> { items: T[]; nextCursor?: string }
export interface AvailableQuizDto {
  assessmentId: string; title: string; deadline: string | null;
  attemptId?: string; status?: AttemptStatus; publishedRevision: number;
  score?: number; maxScore?: number;
}
