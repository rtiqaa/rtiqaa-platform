import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AIContextBuilder } from '../server/platform/ai/context/contextBuilder.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import type { User } from '../server/platform/types.ts';

describe('Academic AI context in intentional memory development mode', () => {
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL, PGHOST: process.env.PGHOST, PGDATABASE: process.env.PGDATABASE, PGMAX_POOL: process.env.PGMAX_POOL };
  let user: User;
  const courseId = 'crs_horizon_math_10a';
  const build = (params = {}, actor = user) => AIContextBuilder.buildContext({
    user: actor, organization: db.getOrganizationBySlug('horizon')!, feature: 'student_tutor', ...params,
  });
  const forbidden = (error: unknown) => error instanceof Error && (error as Error & { statusCode?: number }).statusCode === 403;

  beforeEach(async () => {
    await closePostgresPool();
    process.env.NODE_ENV = 'test';
    delete process.env.DATABASE_URL;
    delete process.env.PGHOST;
    delete process.env.PGDATABASE;
    db.resetData();
    user = db.getUserById('usr_horizon_s_omar')!;
  });
  after(async () => {
    await closePostgresPool();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  it('retains allowed student course, plain lesson content and classroom instruction', async () => {
    const course = db.getCourseById(courseId, user.organizationId!)!;
    const lesson = db.createLesson({ organizationId: course.organizationId, courseId, title: 'درس منشور', contentHtml: '<p>محتوى آمن</p>', isPublished: true, orderIndex: 1 });
    const context = await build({ courseId, lessonId: lesson.id });
    assert.equal(context.course?.id, courseId);
    assert.equal(context.lesson?.id, lesson.id);
    assert.match(context.formattedContextText, /محتوى آمن/);
    assert.doesNotMatch(context.formattedContextText, /<p>/);
    assert.match(context.systemInstruction, /المرحلة\/الصف:/);
  });

  it('rejects a student course outside their current classroom and a missing classroom', async () => {
    await assert.rejects(build({ courseId }, { ...user, classroomId: 'other-class' }), forbidden);
    await assert.rejects(build({ courseId }, { ...user, classroomId: undefined }), forbidden);
  });

  it('rejects cross-tenant courses and mismatched authenticated organization', async () => {
    const other = db.getOrganizationBySlug('elite')!;
    const course = db.getCourses(other.id)[0];
    await assert.rejects(build({ courseId: course.id }), forbidden);
    await assert.rejects(build({}, { ...user, organizationId: other.id }), forbidden);
  });

  it('rejects unpublished lessons for students but allows the primary teacher', async () => {
    const course = db.getCourseById(courseId, user.organizationId!)!;
    const lesson = db.createLesson({ organizationId: course.organizationId, courseId, title: 'مسودة خاصة', contentHtml: 'غير منشور', isPublished: false, orderIndex: 1 });
    await assert.rejects(build({ lessonId: lesson.id }), forbidden);
    const teacher = db.getUserById(course.teacherId!)!;
    const context = await build({ lessonId: lesson.id }, teacher);
    assert.equal(context.course?.id, courseId);
    assert.equal(context.lesson?.id, lesson.id);
  });

  it('rejects a lesson belonging to another course even for an organization admin', async () => {
    const course = db.getCourseById(courseId, user.organizationId!)!;
    const another = db.createCourse({ ...course, title: 'Other course' });
    const lesson = db.createLesson({ organizationId: course.organizationId, courseId: another.id, title: 'Other lesson', contentHtml: 'Not requested', isPublished: true, orderIndex: 1 });
    const admin = db.getUsersByOrg(course.organizationId, 'ORG_ADMIN')[0];
    await assert.rejects(build({ courseId, lessonId: lesson.id }, admin), forbidden);
  });

  it('rejects an unassigned teacher while keeping parent chat general', async () => {
    await assert.rejects(build({ courseId }, { ...user, role: 'TEACHER' }), forbidden);
    const parent = { ...user, role: 'PARENT' as const };
    await assert.rejects(build({ courseId }, parent), forbidden);
    const context = await build({}, parent);
    assert.equal(context.course, undefined);
    assert.equal(context.lesson, undefined);
  });

  it('fails closed in production with no database even when a memory course exists', async () => {
    process.env.NODE_ENV = 'production';
    await assert.rejects(build({ courseId }));
  });

  it('fails closed with configured but unusable PostgreSQL in development', async () => {
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_URL = 'postgresql://unused@127.0.0.1:1/unused';
    process.env.PGMAX_POOL = '0';
    await assert.rejects(build({ courseId }));
  });
});
