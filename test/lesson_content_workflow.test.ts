import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

describe('Lesson content workflow', () => {
  let server: Server;
  let baseUrl = '';
  let adminToken = '';
  let teacherToken = '';
  let studentToken = '';
  let otherSchoolToken = '';
  let courseId = '';
  let otherCourseId = '';
  let firstLessonId = '';
  let secondLessonId = '';
  let otherCourseLessonId = '';

  async function request(method: string, route: string, token: string, body?: unknown) {
    const response = await fetch(`${baseUrl}/api/v1${route}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  async function persona(personaName: string, tenantSlug: string) {
    const response = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona: personaName, tenantSlug }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).token as string;
  }

  before(async () => {
    process.env.NODE_ENV = 'test';
    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    adminToken = await persona('admin', 'horizon');
    teacherToken = await persona('teacher', 'horizon');
    studentToken = await persona('student', 'horizon');
    otherSchoolToken = await persona('teacher', 'elite');
    const studentCourses = await request('GET', '/courses', studentToken);
    assert.equal(studentCourses.status, 200);
    assert.ok(studentCourses.body.data.length > 0, 'the student fixture must have an accessible course');
    courseId = studentCourses.body.data[0].id;
    const adminCourses = await request('GET', '/courses', adminToken);
    assert.equal(adminCourses.status, 200);
    otherCourseId = adminCourses.body.data.find((course: { id: string; teacherId: string }) =>
      course.id !== courseId && course.teacherId !== 'usr_horizon_teacher',
    )?.id;
    assert.ok(otherCourseId, 'the fixture must have a course assigned to another teacher');
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closePostgresPool();
  });

  it('creates two real lessons and reads their details', async () => {
    const first = await request('POST', '/lessons', adminToken, {
      courseId,
      title: 'رحلة الدرس الأولى',
      contentHtml: '<h2>مقدمة</h2><p>محتوى تعليمي محفوظ.</p>',
      attachments: [{ name: 'مرجع_موجود.pdf', url: 'legacy://lesson/reference', size: '320 KB' }],
      isPublished: true,
    });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    firstLessonId = first.body.data.id;

    const second = await request('POST', '/lessons', adminToken, {
      courseId,
      title: 'رحلة الدرس الثانية',
      contentHtml: '<p>المحتوى الثاني.</p>',
      isPublished: true,
    });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    secondLessonId = second.body.data.id;

    const otherCourseLesson = await request('POST', '/lessons', adminToken, {
      courseId: otherCourseId,
      title: 'درس في مقرر آخر',
      contentHtml: '<p>لا يدخل في ترتيب المقرر المختار.</p>',
      isPublished: true,
    });
    assert.equal(otherCourseLesson.status, 200, JSON.stringify(otherCourseLesson.body));
    otherCourseLessonId = otherCourseLesson.body.data.id;

    const detail = await request('GET', `/lessons/${firstLessonId}`, adminToken);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.contentHtml, '<h2>مقدمة</h2><p>محتوى تعليمي محفوظ.</p>');
    assert.deepEqual(detail.body.data.attachments, [
      { name: 'مرجع_موجود.pdf', url: 'legacy://lesson/reference', size: '320 KB' },
    ]);
  });

  it('edits, drafts, publishes, and exposes only published content to the student', async () => {
    const draft = await request('PUT', `/lessons/${firstLessonId}`, adminToken, {
      title: 'رحلة الدرس الأولى — محدّث',
      contentHtml: '<p>المحتوى المحدّث فعليًا.</p>',
      isPublished: false,
    });
    assert.equal(draft.status, 200, JSON.stringify(draft.body));
    assert.equal(draft.body.data.title, 'رحلة الدرس الأولى — محدّث');
    assert.deepEqual(draft.body.data.attachments, [
      { name: 'مرجع_موجود.pdf', url: 'legacy://lesson/reference', size: '320 KB' },
    ], 'editing without an attachments field must preserve existing attachment metadata');

    const hidden = await request('GET', `/lessons/${firstLessonId}`, studentToken);
    assert.equal(hidden.status, 403);
    const studentList = await request('GET', `/lessons/course/${courseId}`, studentToken);
    assert.equal(studentList.status, 200);
    assert.equal(studentList.body.data.some((lesson: { id: string }) => lesson.id === firstLessonId), false);

    const published = await request('PUT', `/lessons/${firstLessonId}`, adminToken, { isPublished: true });
    assert.equal(published.status, 200);
    const visible = await request('GET', `/lessons/${firstLessonId}`, studentToken);
    assert.equal(visible.status, 200);
    assert.equal(visible.body.data.contentHtml, '<p>المحتوى المحدّث فعليًا.</p>');
  });

  it('reorders only an exact course list and rejects missing, duplicate, or foreign ids', async () => {
    const list = await request('GET', `/lessons/course/${courseId}`, adminToken);
    assert.equal(list.status, 200);
    const originalIds = list.body.data.map((lesson: { id: string }) => lesson.id) as string[];
    const targetIds = [secondLessonId, firstLessonId, ...originalIds.filter((id) => id !== firstLessonId && id !== secondLessonId)];
    const reordered = await request('PUT', `/lessons/course/${courseId}/order`, adminToken, { lessonIds: targetIds });
    assert.equal(reordered.status, 200, JSON.stringify(reordered.body));
    assert.deepEqual(reordered.body.data.map((lesson: { id: string }) => lesson.id), targetIds);

    const stale = await request('PUT', `/lessons/course/${courseId}/order`, adminToken, { lessonIds: [firstLessonId] });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'LESSON_ORDER_CHANGED');

    const duplicateIds = [...targetIds];
    duplicateIds[duplicateIds.length - 1] = duplicateIds[0];
    const duplicate = await request('PUT', `/lessons/course/${courseId}/order`, adminToken, { lessonIds: duplicateIds });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error, 'LESSON_ORDER_CHANGED');

    const foreignIds = [...targetIds];
    foreignIds[foreignIds.length - 1] = otherCourseLessonId;
    const foreign = await request('PUT', `/lessons/course/${courseId}/order`, adminToken, { lessonIds: foreignIds });
    assert.equal(foreign.status, 409);
    assert.equal(foreign.body.error, 'LESSON_ORDER_CHANGED');

    const unchanged = await request('GET', `/lessons/course/${courseId}`, adminToken);
    assert.deepEqual(unchanged.body.data.map((lesson: { id: string }) => lesson.id), targetIds);
  });

  it('isolates another school and rejects protected or malformed updates', async () => {
    const isolated = await request('GET', `/lessons/course/${courseId}`, otherSchoolToken);
    assert.equal(isolated.status, 404);
    const unassignedCourse = await request('GET', `/lessons/course/${otherCourseId}`, teacherToken);
    assert.equal(unassignedCourse.status, 403);
    const unassignedLesson = await request('GET', `/lessons/${otherCourseLessonId}`, teacherToken);
    assert.equal(unassignedLesson.status, 403);
    const forbidden = await request('PUT', `/lessons/${firstLessonId}`, studentToken, { title: 'غير مصرح' });
    assert.equal(forbidden.status, 403);
    const protectedField = await request('PUT', `/lessons/${firstLessonId}`, adminToken, { organizationId: 'org_elite_001' });
    assert.equal(protectedField.status, 400);
    assert.equal(protectedField.body.error, 'INVALID_LESSON_FIELD');
  });
});
