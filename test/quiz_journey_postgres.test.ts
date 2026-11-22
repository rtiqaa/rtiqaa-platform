import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import pg from 'pg';
import { createApp } from '../server.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { createQuizFixture, quizKey, quizTestUrl, type QuizFixture } from './helpers/quizFixtures.ts';

describe('Online assessment whole journey integration with isolated PostgreSQL (Task 11)', { skip: !quizTestUrl() }, () => {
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
    process.env.AUTH_SECRET = 'isolated-quiz-journey-test';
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

  it('completes the entire authoring -> student attempt -> review -> existing gradebook reporting lifecycle', async () => {
    const draftRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/draft`, {
      method: 'PUT', headers: headers(f.teacher.token, f.orgA),
      body: JSON.stringify({ expectedDraftRevision: 0, questions: f.questions }),
    });
    assert.equal(draftRes.status, 200);
    const draftData = (await draftRes.json() as any).data;
    assert.equal(draftData.draftRevision, 1);
    assert.equal(draftData.questions.length, 3);

    const publishRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/publish`, {
      method: 'POST', headers: headers(f.teacher.token, f.orgA),
      body: JSON.stringify({ expectedDraftRevision: 1 }),
    });
    assert.equal(publishRes.status, 200);
    const publishData = (await publishRes.json() as any).data;
    assert.equal(publishData.publishedRevision, 1);

    const startRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/attempt`, {
      method: 'POST', headers: headers(f.student.token, f.orgA),
    });
    assert.equal(startRes.status, 200);
    const attempt = (await startRes.json() as any).data;
    assert.equal(attempt.status, 'IN_PROGRESS');
    assert.equal(attempt.answerRevision, 0);

    const saveAnswersRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/answers`, {
      method: 'PUT', headers: headers(f.student.token, f.orgA),
      body: JSON.stringify({ expectedAnswerRevision: 0, answers: [
        { questionId: 'mcq', value: 'b' }, { questionId: 'tf', value: false },
        { questionId: 'short', value: 'إجابة الطالب النموذجية على السؤال المقالي.' },
      ] }),
    });
    assert.equal(saveAnswersRes.status, 200);
    const savedAttempt = (await saveAnswersRes.json() as any).data;
    assert.equal(savedAttempt.answerRevision, 1);

    const resumeRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}`, { headers: headers(f.student.token, f.orgA) });
    assert.equal(resumeRes.status, 200);
    const resumedAttempt = (await resumeRes.json() as any).data;
    assert.equal(resumedAttempt.answerRevision, 1);
    assert.equal(resumedAttempt.answers.length, 3);

    const submitRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/submit`, {
      method: 'POST', headers: headers(f.student.token, f.orgA), body: JSON.stringify({ expectedAnswerRevision: 1 }),
    });
    assert.equal(submitRes.status, 200);
    const submittedAttempt = (await submitRes.json() as any).data;
    assert.equal(submittedAttempt.status, 'NEEDS_REVIEW');

    const queueRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/review`, { headers: headers(f.teacher.token, f.orgA) });
    assert.equal(queueRes.status, 200);
    const queueData = (await queueRes.json() as any).data;
    assert.equal(queueData.items.length, 1);
    assert.equal(queueData.items[0].attemptId, attempt.id);

    const reviewDetailRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/review`, { headers: headers(f.teacher.token, f.orgA) });
    assert.equal(reviewDetailRes.status, 200);
    const reviewDetail = (await reviewDetailRes.json() as any).data;
    assert.deepEqual(reviewDetail.requiredManualIds, ['short']);

    const finalizeRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/review`, {
      method: 'PUT', headers: headers(f.teacher.token, f.orgA),
      body: JSON.stringify({ expectedReviewRevision: 0, finalize: true, marks: [{ questionId: 'short', score: 6.0 }] }),
    });
    assert.equal(finalizeRes.status, 200);
    const finalizedReview = (await finalizeRes.json() as any).data;
    assert.equal(finalizedReview.status, 'GRADED');
    assert.equal(finalizedReview.result.score, 9.0);
    assert.equal(finalizedReview.result.maxScore, 10.0);
    assert.equal(finalizedReview.result.gradingSource, 'QUIZ_REVIEW');

    const rosterRes = await fetch(`${baseUrl}/api/v1/gradebook/assessments/${f.assessmentId}/grades`, { headers: headers(f.teacher.token, f.orgA) });
    assert.equal(rosterRes.status, 200);
    const rosterData = (await rosterRes.json() as any).data;
    const studentEntry = rosterData.roster.find((r: any) => r.studentId === f.student.id);
    assert.ok(studentEntry);
    assert.equal(studentEntry.score, 9.0);

    const matrixRes = await fetch(`${baseUrl}/api/v1/gradebook?courseId=${f.courseId}`, { headers: headers(f.teacher.token, f.orgA) });
    assert.equal(matrixRes.status, 200);
    const matrixData = (await matrixRes.json() as any).data;
    assert.ok(matrixData.assessments.some((a: any) => a.id === f.assessmentId));

    const myGradesRes = await fetch(`${baseUrl}/api/v1/gradebook/my-grades`, { headers: headers(f.student.token, f.orgA) });
    assert.equal(myGradesRes.status, 200);

    const parentPerfRes = await fetch(`${baseUrl}/api/v1/gradebook/student/${f.student.id}/performance`, { headers: headers(f.parent.token, f.orgA) });
    assert.equal(parentPerfRes.status, 200);
    const parentPerfData = (await parentPerfRes.json() as any).data;
    const parentCourse = parentPerfData.courses.find((c: any) => c.courseId === f.courseId);
    assert.ok(parentCourse);
    assert.equal(parentCourse.earnedPoints, 9.0);

    const gradesCount = await pool.query('SELECT count(*) FROM assessment_grades WHERE quiz_attempt_id = $1', [attempt.id]);
    assert.equal(gradesCount.rows[0].count, '1');
    const auditCount = await pool.query("SELECT count(*) FROM audit_logs WHERE resource_id = $1 AND action = 'QUIZ_FINALIZED'", [attempt.id]);
    assert.equal(auditCount.rows[0].count, '1');
  });

  it('enforces multi-tenant isolation across all quiz operations', async () => {
    await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/draft`, {
      method: 'PUT', headers: headers(f.teacher.token, f.orgA), body: JSON.stringify({ expectedDraftRevision: 0, questions: f.questions }),
    });
    const foreignDraftRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/draft`, { headers: headers(f.foreignStudent.token, f.orgB) });
    assert.ok([403, 404].includes(foreignDraftRes.status));
    const foreignStartRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/attempt`, {
      method: 'POST', headers: headers(f.foreignStudent.token, f.orgB),
    });
    assert.ok([403, 404].includes(foreignStartRes.status));
  });

  it('preserves ordinary manual assessment grading lifecycle without interference', async () => {
    const manualAssessmentId = quizKey('manual_ass');
    const classRow = await pool.query('SELECT classroom_id, subject_id, term_id, academic_year_id FROM assessments WHERE id = $1', [f.assessmentId]);
    const { classroom_id, subject_id, term_id, academic_year_id } = classRow.rows[0];
    await pool.query(`INSERT INTO assessments(id, organization_id, course_id, subject_id, classroom_id, term_id, academic_year_id, title, max_score, status)
       VALUES($1, $2, $3, $4, $5, $6, $7, 'Manual Homework', 20, 'PUBLISHED')`,
      [manualAssessmentId, f.orgA, f.courseId, subject_id, classroom_id, term_id, academic_year_id]);
    const manualGradeRes = await fetch(`${baseUrl}/api/v1/gradebook/assessments/${manualAssessmentId}/grades`, {
      method: 'POST', headers: headers(f.teacher.token, f.orgA),
      body: JSON.stringify({ grades: [{ studentId: f.student.id, score: 18, feedback: 'Well done' }] }),
    });
    assert.equal(manualGradeRes.status, 200);
    const gradeRow = await pool.query('SELECT grading_source, quiz_attempt_id, score FROM assessment_grades WHERE assessment_id = $1 AND student_id = $2', [manualAssessmentId, f.student.id]);
    assert.equal(gradeRow.rows.length, 1);
    assert.equal(gradeRow.rows[0].grading_source, 'MANUAL');
    assert.equal(gradeRow.rows[0].quiz_attempt_id, null);
    assert.equal(Number(gradeRow.rows[0].score), 18);
  });

  it('rolls back atomically if audit log insertion fails during finalization', async () => {
    await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/draft`, {
      method: 'PUT', headers: headers(f.teacher.token, f.orgA), body: JSON.stringify({ expectedDraftRevision: 0, questions: f.questions }),
    });
    await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/publish`, {
      method: 'POST', headers: headers(f.teacher.token, f.orgA), body: JSON.stringify({ expectedDraftRevision: 1 }),
    });
    const startRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/attempt`, { method: 'POST', headers: headers(f.student.token, f.orgA) });
    const attempt = (await startRes.json() as any).data;
    await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/answers`, {
      method: 'PUT', headers: headers(f.student.token, f.orgA),
      body: JSON.stringify({ expectedAnswerRevision: 0, answers: [{ questionId: 'short', value: 'Answer' }] }),
    });
    await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/submit`, {
      method: 'POST', headers: headers(f.student.token, f.orgA), body: JSON.stringify({ expectedAnswerRevision: 1 }),
    });
    await pool.query(`
      CREATE OR REPLACE FUNCTION fail_finalized_audit_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action = 'QUIZ_FINALIZED' THEN RAISE EXCEPTION 'Simulated audit log failure'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER fail_finalized_audit_trg BEFORE INSERT ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION fail_finalized_audit_trigger();
    `);
    const finalizeRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}/review`, {
      method: 'PUT', headers: headers(f.teacher.token, f.orgA),
      body: JSON.stringify({ expectedReviewRevision: 0, finalize: true, marks: [{ questionId: 'short', score: 5.0 }] }),
    });
    assert.equal(finalizeRes.status, 500);
    const gradesCount = await pool.query('SELECT count(*) FROM assessment_grades WHERE quiz_attempt_id = $1', [attempt.id]);
    assert.equal(gradesCount.rows[0].count, '0');
    const attemptRow = await pool.query('SELECT status, review_revision FROM quiz_attempts WHERE id = $1', [attempt.id]);
    assert.equal(attemptRow.rows[0].status, 'NEEDS_REVIEW');
    assert.equal(attemptRow.rows[0].review_revision, 0);
  });

  it('resumes existing attempts when new starts are disabled by capability flag', async () => {
    await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/draft`, {
      method: 'PUT', headers: headers(f.teacher.token, f.orgA), body: JSON.stringify({ expectedDraftRevision: 0, questions: f.questions }),
    });
    await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/publish`, {
      method: 'POST', headers: headers(f.teacher.token, f.orgA), body: JSON.stringify({ expectedDraftRevision: 1 }),
    });
    const startRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/attempt`, { method: 'POST', headers: headers(f.student.token, f.orgA) });
    assert.equal(startRes.status, 200);
    const attempt = (await startRes.json() as any).data;
    process.env.ONLINE_ASSESSMENTS_ENABLED = 'false';
    const resumeStartRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${f.assessmentId}/attempt`, { method: 'POST', headers: headers(f.student.token, f.orgA) });
    assert.equal(resumeStartRes.status, 200);
    const resumed = (await resumeStartRes.json() as any).data;
    assert.equal(resumed.id, attempt.id);
    const directGetRes = await fetch(`${baseUrl}/api/v1/quizzes/attempts/${attempt.id}`, { headers: headers(f.student.token, f.orgA) });
    assert.equal(directGetRes.status, 200);

    const newAssId = quizKey('new_ass');
    const classRow = await pool.query('SELECT classroom_id, subject_id, term_id, academic_year_id FROM assessments WHERE id = $1', [f.assessmentId]);
    const { classroom_id, subject_id, term_id, academic_year_id } = classRow.rows[0];
    await pool.query(`INSERT INTO assessments(id, organization_id, course_id, subject_id, classroom_id, term_id, academic_year_id, title, max_score, status)
       VALUES($1, $2, $3, $4, $5, $6, $7, 'Second Quiz', 10, 'PUBLISHED')`,
      [newAssId, f.orgA, f.courseId, subject_id, classroom_id, term_id, academic_year_id]);
    await pool.query(
      `INSERT INTO assessment_quizzes(
         organization_id, assessment_id, draft_revision, published_revision, published_at,
         max_score, course_id, subject_id, classroom_id, term_id, academic_year_id
       )
       VALUES($1, $2, 1, 1, clock_timestamp(), 10, $3, $4, $5, $6, $7)`,
      [f.orgA, newAssId, f.courseId, subject_id, classroom_id, term_id, academic_year_id]
    );

    const forbiddenStartRes = await fetch(`${baseUrl}/api/v1/quizzes/assessments/${newAssId}/attempt`, { method: 'POST', headers: headers(f.student.token, f.orgA) });
    assert.ok([403, 503].includes(forbiddenStartRes.status));
  });
});
