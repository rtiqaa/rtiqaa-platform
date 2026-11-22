import type { AnswerValue, AttemptStatus, AuthorQuestion, QuizResultDto } from '../../../shared/quizContracts.ts';
import type { Assessment } from '../types.ts';

export interface QuizCourseContext {
  id:string;organizationId:string;subjectId:string;classroomId:string;termId:string;academicYearId:string;teacherId?:string;
}
export interface QuizContext { organizationId:string;assessment:Assessment;course:QuizCourseContext;actor:QuizActor }
export type QuizAssessmentMutation = {kind:'MANUAL_GRADES'}|{kind:'PATCH';patch:unknown}|{kind:'DELETE'};

export interface QuizActor { id: string; email: string; role: string }
export interface PublishedQuiz {
  organizationId: string; assessmentId: string; publishedRevision: number; maxScore: number;
  questions: readonly AuthorQuestion[]; deadline: string | null; courseId: string; subjectId: string;
  classroomId: string; termId: string; academicYearId: string;
}
export interface AttemptRecord {
  id: string; organizationId: string; assessmentId: string; studentId: string; publishedRevision: number;
  status: AttemptStatus; answerRevision: number; reviewRevision: number; startedAt: string;
  submittedAt: string | null; gradedAt: string | null; score: number | null;
  gradingSource: QuizResultDto['gradingSource'] | null;
}
export interface AnswerRecord { attemptId: string; questionId: string; value: AnswerValue }
export interface SubmissionScore {
  objectiveCents: number; automaticQuestionCents: Record<string, number>; requiredManualIds: string[]; finalCents?: number;
}
export type QuizAuditAction = 'QUIZ_DRAFT_SAVED' | 'QUIZ_PUBLISHED' | 'QUIZ_ATTEMPT_STARTED' |
  'QUIZ_ANSWERS_SAVED' | 'QUIZ_SUBMITTED' | 'QUIZ_REVIEW_SAVED' | 'QUIZ_FINALIZED';

export class QuizError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  constructor(code: string, httpStatus = 400) {
    super(code);
    this.name = 'QuizError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
