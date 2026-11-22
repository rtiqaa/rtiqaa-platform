import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import { quizApi } from '../src/platform/services/quizApi.ts';
import { platformApi } from '../src/platform/services/api.ts';

describe('quizApi client unit test suite', () => {
  let captured: { endpoint: string; options?: RequestInit }[] = [];

  beforeEach(() => {
    captured = [];
  });

  // Stub platformApi.requestQuiz
  (platformApi as any).requestQuiz = async <T>(endpoint: string, options?: RequestInit): Promise<T> => {
    captured.push({ endpoint, options });
    if (endpoint === '/quizzes/capabilities') {
      return { schemaReady: true, canAuthor: true, canStart: true, canResume: true } as unknown as T;
    }
    if (endpoint.includes('/draft')) {
      return { assessmentId: 'a1', draftRevision: 1, publishedRevision: null, editable: true, questions: [] } as unknown as T;
    }
    if (endpoint.includes('/publish')) {
      return { assessmentId: 'a1', draftRevision: 1, publishedRevision: 1, editable: false, questions: [] } as unknown as T;
    }
    if (endpoint.startsWith('/quizzes/available')) {
      return { items: [{ assessmentId: 'a1', title: 'Quiz 1', deadline: null, publishedRevision: 1 }] } as unknown as T;
    }
    if (endpoint.includes('/attempt') && options?.method === 'POST') {
      return { id: 'att1', assessmentId: 'a1', publishedRevision: 1, status: 'IN_PROGRESS', answerRevision: 0, questions: [], answers: [], deadline: null, startedAt: new Date().toISOString() } as unknown as T;
    }
    if (endpoint.includes('/answers')) {
      return { id: 'att1', assessmentId: 'a1', publishedRevision: 1, status: 'IN_PROGRESS', answerRevision: 1, questions: [], answers: [], deadline: null, startedAt: new Date().toISOString() } as unknown as T;
    }
    if (endpoint.includes('/submit')) {
      return { id: 'att1', assessmentId: 'a1', publishedRevision: 1, status: 'GRADED', answerRevision: 1, questions: [], answers: [], deadline: null, startedAt: new Date().toISOString(), result: { score: 10, maxScore: 10, gradingSource: 'QUIZ_AUTO', gradedAt: new Date().toISOString() } } as unknown as T;
    }
    if (endpoint.includes('/review') && options?.method === 'PUT') {
      return { attemptId: 'att1', studentId: 's1', studentName: 'Student', status: 'GRADED', reviewRevision: 1, answers: [], requiredManualIds: [], marks: [] } as unknown as T;
    }
    if (endpoint.includes('/review')) {
      return { items: [] } as unknown as T;
    }
    if (endpoint.startsWith('/quizzes/attempts/')) {
      return { id: 'att1', assessmentId: 'a1', status: 'IN_PROGRESS' } as unknown as T;
    }
    return {} as unknown as T;
  };

  it('delegates getCapabilities to GET /quizzes/capabilities', async () => {
    const res = await quizApi.getCapabilities();
    assert.equal(res.schemaReady, true);
    assert.equal(captured[0].endpoint, '/quizzes/capabilities');
    assert.equal(captured[0].options, undefined);
  });

  it('delegates getDraft to GET /quizzes/assessments/:id/draft', async () => {
    const res = await quizApi.getDraft('assess-123');
    assert.equal(res.assessmentId, 'a1');
    assert.equal(captured[0].endpoint, '/quizzes/assessments/assess-123/draft');
  });

  it('delegates saveDraft to PUT /quizzes/assessments/:id/draft with serialized body', async () => {
    const res = await quizApi.saveDraft('assess-123', { expectedDraftRevision: 0, questions: [] });
    assert.equal(res.draftRevision, 1);
    assert.equal(captured[0].endpoint, '/quizzes/assessments/assess-123/draft');
    assert.equal(captured[0].options?.method, 'PUT');
    assert.deepEqual(JSON.parse(captured[0].options?.body as string), { expectedDraftRevision: 0, questions: [] });
  });

  it('delegates publish to POST /quizzes/assessments/:id/publish', async () => {
    const res = await quizApi.publish('assess-123', 1);
    assert.equal(res.publishedRevision, 1);
    assert.equal(captured[0].endpoint, '/quizzes/assessments/assess-123/publish');
    assert.equal(captured[0].options?.method, 'POST');
    assert.deepEqual(JSON.parse(captured[0].options?.body as string), { expectedDraftRevision: 1 });
  });

  it('delegates listAvailable with optional cursor', async () => {
    await quizApi.listAvailable();
    assert.equal(captured[0].endpoint, '/quizzes/available');
    await quizApi.listAvailable('cur123');
    assert.equal(captured[1].endpoint, '/quizzes/available?cursor=cur123');
  });

  it('delegates startAttempt to POST /quizzes/assessments/:id/attempt', async () => {
    const res = await quizApi.startAttempt('assess-123');
    assert.equal(res.id, 'att1');
    assert.equal(captured[0].endpoint, '/quizzes/assessments/assess-123/attempt');
    assert.equal(captured[0].options?.method, 'POST');
  });

  it('delegates getStudentAttempt and saveAnswers and submit', async () => {
    await quizApi.getStudentAttempt('att-1');
    assert.equal(captured[0].endpoint, '/quizzes/attempts/att-1');

    await quizApi.saveAnswers('att-1', { expectedAnswerRevision: 0, answers: [] });
    assert.equal(captured[1].endpoint, '/quizzes/attempts/att-1/answers');
    assert.equal(captured[1].options?.method, 'PUT');

    await quizApi.submit('att-1', 1);
    assert.equal(captured[2].endpoint, '/quizzes/attempts/att-1/submit');
    assert.equal(captured[2].options?.method, 'POST');
  });

  it('delegates listReviews and saveReview', async () => {
    await quizApi.listReviews('assess-123', 'nextPage');
    assert.equal(captured[0].endpoint, '/quizzes/assessments/assess-123/review?cursor=nextPage');

    await quizApi.saveReview('att-1', { expectedReviewRevision: 0, finalize: true, marks: [] });
    assert.equal(captured[1].endpoint, '/quizzes/attempts/att-1/review');
    assert.equal(captured[1].options?.method, 'PUT');
  });
});
