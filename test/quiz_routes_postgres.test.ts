import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import pg from 'pg';
import { createApp } from '../server.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { createQuizFixture, quizTestUrl, type QuizFixture } from './helpers/quizFixtures.ts';

describe('Online assessment HTTP routes with isolated PostgreSQL', { skip: !quizTestUrl() }, () => {
  let pool: pg.Pool;
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>['listen']>;
  let baseUrl: string;
  let f: QuizFixture;

  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_SECRET: process.env.AUTH_SECRET,
    ONLINE_ASSESSMENTS_ENABLED: process.env.ONLINE_ASSESSMENTS_ENABLED,
  };

  before(async () => {
    await closePostgresPool();
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = quizTestUrl()!;
    process.env.AUTH_SECRET = 'isolated-quiz-routes-test';
    process.env.ONLINE_ASSESSMENTS_ENABLED = 'true';
    pool = new pg.Pool({ connectionString: quizTestUrl() });
    const app = await createApp({ identityRepository: new PostgresIdentityRepository(() => pool) });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        assert.ok(addr && typeof addr !== 'string');
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await pool.end();
    await closePostgresPool();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  beforeEach(async () => {
    process.env.ONLINE_ASSESSMENTS_ENABLED = 'true';
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await pool.query(fs.readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
    f = await createQuizFixture(pool);
  });

  const headers = (token?: string, orgSlug?: string) => ({
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(orgSlug ? { 'X-Tenant-Slug': orgSlug } : {}),
  });

  it('sets Cache-Control no-store private and returns 401 for unauthenticated requests', async () => {
    const res = await fetch(`${baseUrl}/api/v1/quizzes/capabilities`, {
      headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': f.orgA },
    });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('cache-control'), 'no-store, private');
  });

  it('capabilities endpoint reflects schema ready and role permissions', async () => {
    const studentRes = await fetch(`${baseUrl}/api/v1/quizzes/capabilities`, {
      headers: headers(f.student.token, f.orgA),
    });
    assert.equal(studentRes.status, 200);
    const studentData = (await studentRes.json() as any).data;
    assert.equal(studentData.schemaReady, true);
    assert.equal(studentData.canAuthor, false);
    assert.equal(studentData.canStart, true);
    assert.equal(studentData.canResume, true);

    const teacherRes = await fetch(`${baseUrl}/api/v1/quizzes/capabilities`, {
      headers: headers(f.teacher.token, f.orgA),
    });
    assert.equal(teacherRes.status, 200);
    const teacherData = (await teacherRes.json() as any).data;
    assert.equal(teacherData.canAuthor, true);
    assert.equal(teacherData.canStart, false);
  });

  it('executes full end-to-end HTTP lifecycle from authoring to student submit and teacher review', async () => {
    // 1. Teacher gets draft (revision 0)
    const draftRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/draft`, {
      headers: headers(f.teacher.token, f.orgA),
    });
    assert.equal(draftRes.status, 200);
    const initialDraft = (await draftRes.json() as any).data;
    assert.equal(initialDraft.draftRevision, 0);

    // 2. Student cannot edit draft (403)
    const studentDraftSave = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/draft`, {
      method: 'PUT',
      headers: headers(f.student.token, f.orgA),
      body: JSON.stringify({ expectedDraftRevision: 0, questions: f.questions }),
    });
    assert.equal(studentDraftSave.status, 403);

    // 3. Teacher saves draft
    const saveDraftRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/draft`, {
      method: 'PUT',
      headers: headers(f.teacher.token, f.orgA),
      body: JSON.stringify({ expectedDraftRevision: 0, questions: f.questions }),
    });
    assert.equal(saveDraftRes.status, 200);
    const savedDraft = (await saveDraftRes.json() as any).data;
    assert.equal(savedDraft.draftRevision, 1);

    // 4. Teacher publishes quiz
    const pubRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/publish`, {
      method: 'POST',
      headers: headers(f.teacher.token, f.orgA),
      body: JSON.stringify({ expectedDraftRevision: 1 }),
    });
    assert.equal(pubRes.status, 200);
    const pubData = (await pubRes.json() as any).data;
    assert.equal(pubData.publishedRevision, 1);

    // 5. Student lists available quizzes
    const availRes = await fetch(`${baseUrl}/api/v1/quizzes/available`, {
      headers: headers(f.student.token, f.orgA),
    });
    assert.equal(availRes.status, 200);
    const availData = (await availRes.json() as any).data;
    assert.equal(availData.items.length, 1);
    assert.equal(availData.items[0].assessmentId, f.assessmentId);

    // 6. Parent cannot start attempt (403)
    const parentAttemptRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/attempt`, {
      method: 'POST',
      headers: headers(f.parent.token, f.orgA),
    });
    assert.equal(parentAttemptRes.status, 403);

    // 7. Student starts attempt
    const startRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/attempt`, {
      method: 'POST',
      headers: headers(f.student.token, f.orgA),
    });
    assert.equal(startRes.status, 200);
    const attempt = (await startRes.json() as any).data;
    assert.equal(attempt.status, 'IN_PROGRESS');
    assert.equal(attempt.answerRevision, 0);

    // 8. Student saves answers
    const answersRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/answers`, {
      method: 'PUT',
      headers: headers(f.student.token, f.orgA),
      body: JSON.stringify({
        expectedAnswerRevision: 0,
        answers: [
          { questionId: 'mcq', value: 'b' },
          { questionId: 'short', value: 'My written answer' },
        ],
      }),
    });
    assert.equal(answersRes.status, 200);
    const afterAnswers = (await answersRes.json() as any).data;
    assert.equal(afterAnswers.answerRevision, 1);

    // 9. Student submits attempt
    const submitRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/submit`, {
      method: 'POST',
      headers: headers(f.student.token, f.orgA),
      body: JSON.stringify({ expectedAnswerRevision: 1 }),
    });
    assert.equal(submitRes.status, 200);
    const afterSubmit = (await submitRes.json() as any).data;
    assert.equal(afterSubmit.status, 'NEEDS_REVIEW');

    // 10. Teacher lists review queue
    const queueRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/review`, {
      headers: headers(f.teacher.token, f.orgA),
    });
    assert.equal(queueRes.status, 200);
    const queueData = (await queueRes.json() as any).data;
    assert.equal(queueData.items.length, 1);

    // 11. Teacher finalizes review
    const reviewSaveRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/review`, {
      method: 'PUT',
      headers: headers(f.teacher.token, f.orgA),
      body: JSON.stringify({
        expectedReviewRevision: 0,
        finalize: true,
        marks: [{ questionId: 'short', score: 6 }],
      }),
    });
    assert.equal(reviewSaveRes.status, 200);
    const reviewData = (await reviewSaveRes.json() as any).data;
    assert.equal(reviewData.status, 'GRADED');
    assert.equal(reviewData.result.score, 8.5);
    assert.equal(reviewData.result.gradingSource, 'QUIZ_REVIEW');
  });
});
