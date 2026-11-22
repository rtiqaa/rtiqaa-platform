import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

describe('Assignment input integrity', () => {
  let server: Server;
  let baseUrl = '';
  let teacherToken = '';
  let studentToken = '';
  let courseId = '';
  let studentAssignmentId = '';

  async function request(method: string, route: string, token: string, body?: unknown) {
    const response = await fetch(`${baseUrl}/api/v1${route}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  before(async () => {
    process.env.NODE_ENV = 'test';
    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    const login = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona: 'teacher', tenantSlug: 'horizon' }),
    });
    assert.equal(login.status, 200);
    teacherToken = (await login.json()).token;

    const studentLogin = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona: 'student', tenantSlug: 'horizon' }),
    });
    assert.equal(studentLogin.status, 200);
    studentToken = (await studentLogin.json()).token;

    const courses = await request('GET', '/courses', teacherToken);
    assert.equal(courses.status, 200);
    assert.ok(courses.body.data.length > 0, 'teacher fixture must have an assigned course');
    courseId = courses.body.data[0].id;

    const studentAssignments = await request('GET', '/assignments', studentToken);
    assert.equal(studentAssignments.status, 200);
    assert.ok(studentAssignments.body.data.length > 0, 'student fixture must have an accessible assignment');
    studentAssignmentId = studentAssignments.body.data[0].id;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closePostgresPool();
  });

  it('rejects repeated assignment course filters instead of coercing them', async () => {
    const response = await request('GET', `/assignments?courseId=${encodeURIComponent(courseId)}&courseId=other-course`, teacherToken);
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_COURSE_ID');
  });

  it('rejects whitespace-only assignment course filters', async () => {
    const response = await request('GET', '/assignments?courseId=%20%20%20', teacherToken);
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_COURSE_ID');
  });

  it('rejects a whitespace-only assignment title', async () => {
    const response = await request('POST', '/assignments', teacherToken, {
      courseId,
      title: '   ',
      description: 'Invalid title must not persist',
      maxScore: 20,
      dueDate: '2026-12-01T12:00:00.000Z',
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_TITLE');
  });

  it('rejects a malformed assignment due date', async () => {
    const response = await request('POST', '/assignments', teacherToken, {
      courseId,
      title: 'واجب صالح العنوان',
      description: 'Invalid date must not persist',
      maxScore: 20,
      dueDate: 'not-a-date',
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_DUE_DATE');
  });

  it('rejects malformed assignment attachment payloads', async () => {
    const response = await request('POST', '/assignments', teacherToken, {
      courseId,
      title: 'واجب بمرفقات غير صالحة',
      description: 'Attachments must use the supported structured payload',
      maxScore: 20,
      dueDate: '2026-12-01T12:00:00.000Z',
      attachments: { url: 'https://example.invalid/file.pdf' },
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_ATTACHMENTS');
  });

  it('rejects non-string assignment course ids before persistence', async () => {
    const response = await request('POST', '/assignments', teacherToken, {
      courseId: { id: courseId },
      title: 'واجب بمعرف مقرر غير صالح',
      description: 'Course id must be a non-empty string',
      maxScore: 20,
      dueDate: '2026-12-01T12:00:00.000Z',
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_COURSE_ID');
  });

  it('rejects whitespace-only assignment course ids before persistence', async () => {
    const response = await request('POST', '/assignments', teacherToken, {
      courseId: '   ',
      title: 'واجب بمعرف مقرر فارغ',
      description: 'Whitespace course ids must not reach persistence',
      maxScore: 20,
      dueDate: '2026-12-01T12:00:00.000Z',
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_COURSE_ID');
  });

  it('rejects non-string assignment descriptions instead of coercing them', async () => {
    const response = await request('POST', '/assignments', teacherToken, {
      courseId,
      title: 'واجب بوصف غير صالح',
      description: { text: 'must not become [object Object]' },
      maxScore: 20,
      dueDate: '2026-12-01T12:00:00.000Z',
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_DESCRIPTION');
  });

  it('rejects non-string submission text instead of silently discarding it', async () => {
    const response = await request('POST', `/assignments/${studentAssignmentId}/submit`, studentToken, {
      submissionText: { answer: 'not valid text' },
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_SUBMISSION_CONTENT');
  });

  it('rejects non-string submission file references instead of silently discarding them', async () => {
    const response = await request('POST', `/assignments/${studentAssignmentId}/submit`, studentToken, {
      submissionText: 'إجابة صحيحة النوع',
      fileAttachmentUrl: { id: 'storage-object' },
    });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'INVALID_SUBMISSION_CONTENT');
  });
});
