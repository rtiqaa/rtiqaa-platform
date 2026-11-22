import { platformApi } from './api.ts';
import type {
  AuthorQuestion,
  AvailableQuizDto,
  DraftInput,
  AnswerBatchInput,
  QuizCapabilitiesDto,
  QuizPage,
  ReviewInput,
  StaffDraftDto,
  StaffReviewDto,
  StudentAttemptDto,
} from '../../../shared/quizContracts.ts';

export type QuestionBankItemInput =
  | { kind: 'MCQ'; prompt: string; points: number; options: Array<{ id: string; text: string }>; correctOptionId: string }
  | { kind: 'TRUE_FALSE'; prompt: string; points: number; correctAnswer: boolean }
  | { kind: 'SHORT_ANSWER'; prompt: string; points: number };

export type QuestionBankItem =
  | { id: string; revision: number; archived: boolean; kind: 'MCQ'; prompt: string; points: number; options: readonly { id: string; text: string }[]; correctOptionId: string }
  | { id: string; revision: number; archived: boolean; kind: 'TRUE_FALSE'; prompt: string; points: number; correctAnswer: boolean }
  | { id: string; revision: number; archived: boolean; kind: 'SHORT_ANSWER'; prompt: string; points: number };

export const quizApi = {
  async getCapabilities(): Promise<QuizCapabilitiesDto> {
    return platformApi.requestQuiz<QuizCapabilitiesDto>('/quizzes/capabilities');
  },

  async listQuestionBank(includeArchived = false): Promise<QuestionBankItem[]> {
    const q = includeArchived ? '?includeArchived=true' : '';
    return platformApi.requestQuiz<QuestionBankItem[]>(`/quizzes/question-bank${q}`);
  },

  async createQuestionBankItem(item: QuestionBankItemInput): Promise<QuestionBankItem> {
    return platformApi.requestQuiz<QuestionBankItem>('/quizzes/question-bank', {
      method: 'POST',
      body: JSON.stringify(item),
    });
  },

  async updateQuestionBankItem(itemId: string, expectedRevision: number, item: QuestionBankItemInput): Promise<QuestionBankItem> {
    return platformApi.requestQuiz<QuestionBankItem>(`/quizzes/question-bank/${encodeURIComponent(itemId)}`, {
      method: 'PUT',
      body: JSON.stringify({ expectedRevision, item }),
    });
  },

  async archiveQuestionBankItem(itemId: string, expectedRevision: number): Promise<QuestionBankItem> {
    return platformApi.requestQuiz<QuestionBankItem>(`/quizzes/question-bank/${encodeURIComponent(itemId)}/archive`, {
      method: 'POST',
      body: JSON.stringify({ expectedRevision }),
    });
  },

  async importQuestionBankItem(assessmentId: string, itemId: string, expectedDraftRevision: number): Promise<AuthorQuestion> {
    return platformApi.requestQuiz<AuthorQuestion>(
      `/quizzes/assessments/${encodeURIComponent(assessmentId)}/question-bank/${encodeURIComponent(itemId)}/import`,
      { method: 'POST', body: JSON.stringify({ expectedDraftRevision }) },
    );
  },

  async getDraft(assessmentId: string): Promise<StaffDraftDto> {
    return platformApi.requestQuiz<StaffDraftDto>(`/quizzes/assessments/${encodeURIComponent(assessmentId)}/draft`);
  },

  async saveDraft(assessmentId: string, input: DraftInput): Promise<StaffDraftDto> {
    return platformApi.requestQuiz<StaffDraftDto>(`/quizzes/assessments/${encodeURIComponent(assessmentId)}/draft`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  async publish(assessmentId: string, expectedDraftRevision: number): Promise<StaffDraftDto> {
    return platformApi.requestQuiz<StaffDraftDto>(`/quizzes/assessments/${encodeURIComponent(assessmentId)}/publish`, {
      method: 'POST',
      body: JSON.stringify({ expectedDraftRevision }),
    });
  },

  async listAvailable(cursor?: string): Promise<QuizPage<AvailableQuizDto>> {
    const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return platformApi.requestQuiz<QuizPage<AvailableQuizDto>>(`/quizzes/available${q}`);
  },

  async startAttempt(assessmentId: string): Promise<StudentAttemptDto> {
    return platformApi.requestQuiz<StudentAttemptDto>(`/quizzes/assessments/${encodeURIComponent(assessmentId)}/attempt`, {
      method: 'POST',
    });
  },

  async getStudentAttempt(attemptId: string): Promise<StudentAttemptDto> {
    return platformApi.requestQuiz<StudentAttemptDto>(`/quizzes/attempts/${encodeURIComponent(attemptId)}`);
  },

  async saveAnswers(attemptId: string, input: AnswerBatchInput): Promise<StudentAttemptDto> {
    return platformApi.requestQuiz<StudentAttemptDto>(`/quizzes/attempts/${encodeURIComponent(attemptId)}/answers`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  async submit(attemptId: string, expectedAnswerRevision: number): Promise<StudentAttemptDto> {
    return platformApi.requestQuiz<StudentAttemptDto>(`/quizzes/attempts/${encodeURIComponent(attemptId)}/submit`, {
      method: 'POST',
      body: JSON.stringify({ expectedAnswerRevision }),
    });
  },

  async listReviews(assessmentId: string, cursor?: string): Promise<QuizPage<StaffReviewDto>> {
    const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return platformApi.requestQuiz<QuizPage<StaffReviewDto>>(`/quizzes/assessments/${encodeURIComponent(assessmentId)}/review${q}`);
  },

  async getReview(attemptId: string): Promise<StaffReviewDto> {
    return platformApi.requestQuiz<StaffReviewDto>(`/quizzes/attempts/${encodeURIComponent(attemptId)}`);
  },

  async saveReview(attemptId: string, input: ReviewInput): Promise<StaffReviewDto> {
    return platformApi.requestQuiz<StaffReviewDto>(`/quizzes/attempts/${encodeURIComponent(attemptId)}/review`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },
};
