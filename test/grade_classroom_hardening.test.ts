import type { Server } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

type AuthResponse = { token: string };
type ApiData<T> = { data: T };
type ErrorResponse = { error: string };
type GradeRecord = { id: string; name: string; sequenceOrder: number };
type ClassroomRecord = { id: string; gradeLevelId: string; name: string; capacity?: number };

describe('Grade and classroom API hardening', () => {
  let server: Server | undefined;
  let baseUrl = '';
  let adminOrg1 = '';
  let adminOrg2 = '';
  let teacherOrg1 = '';
  let studentOrg1 = '';

  const jsonHeaders = (token: string) => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  });

  const login = async (persona: string, tenantSlug: string) => {
    const response = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona, tenantSlug }),
    });
    assert.equal(response.status, 200);
    return ((await response.json()) as AuthResponse).token;
  };

  const createGrade = async (token: string, name: string, sequenceOrder: number): Promise<GradeRecord> => {
    const response = await fetch(`${baseUrl}/api/v1/academic/grades`, {
      method: 'POST',
      headers: jsonHeaders(token),
      body: JSON.stringify({ name, sequenceOrder }),
    });
    assert.equal(response.status, 201);
    return ((await response.json()) as ApiData<GradeRecord>).data;
  };

  const createClassroom = async (
    token: string,
    gradeLevelId: string,
    name: string,
    capacity = 30,
  ): Promise<ClassroomRecord> => {
    const response = await fetch(`${baseUrl}/api/v1/academic/classrooms`, {
      method: 'POST',
      headers: jsonHeaders(token),
      body: JSON.stringify({ gradeLevelId, name, capacity }),
    });
    assert.equal(response.status, 201);
    return ((await response.json()) as ApiData<ClassroomRecord>).data;
  };

  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_2026';
    const app = await createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server?.address();
        assert.ok(address && typeof address !== 'string');
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    await closePostgresPool();
  });

  beforeEach(async () => {
    db.resetData();
    adminOrg1 = await login('admin', 'horizon');
    adminOrg2 = await login('admin', 'elite');
    teacherOrg1 = await login('teacher', 'horizon');
    studentOrg1 = await login('student', 'horizon');
  });

  it('blocks teacher and student create, update, and delete mutations', async () => {
    const grade = await createGrade(adminOrg1, 'Hardening Grade', 40);
    const classroom = await createClassroom(adminOrg1, grade.id, 'Hardening A', 24);

    for (const token of [teacherOrg1, studentOrg1]) {
      const gradeCreate = await fetch(`${baseUrl}/api/v1/academic/grades`, {
        method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ name: 'Forbidden', sequenceOrder: 41 }),
      });
      assert.equal(gradeCreate.status, 403);
      const gradeUpdate = await fetch(`${baseUrl}/api/v1/academic/grades/${grade.id}`, {
        method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ name: 'Forbidden update' }),
      });
      assert.equal(gradeUpdate.status, 403);
      const gradeDelete = await fetch(`${baseUrl}/api/v1/academic/grades/${grade.id}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(gradeDelete.status, 403);

      const classroomCreate = await fetch(`${baseUrl}/api/v1/academic/classrooms`, {
        method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ gradeLevelId: grade.id, name: 'Forbidden', capacity: 20 }),
      });
      assert.equal(classroomCreate.status, 403);
      const classroomUpdate = await fetch(`${baseUrl}/api/v1/academic/classrooms/${classroom.id}`, {
        method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ capacity: 99 }),
      });
      assert.equal(classroomUpdate.status, 403);
      const classroomDelete = await fetch(`${baseUrl}/api/v1/academic/classrooms/${classroom.id}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(classroomDelete.status, 403);
    }

    const gradeRead = await fetch(`${baseUrl}/api/v1/academic/grades/${grade.id}`, {
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    assert.equal(gradeRead.status, 200);
    const classroomRead = await fetch(`${baseUrl}/api/v1/academic/classrooms/${classroom.id}`, {
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    assert.equal(classroomRead.status, 200);
    assert.equal(((await classroomRead.json()) as ApiData<ClassroomRecord>).data.capacity, 24);
  });

  it('prevents cross-tenant reads, updates, deletes, filtering, and grade attachment', async () => {
    const grade = await createGrade(adminOrg1, 'Tenant A Grade', 42);
    const classroom = await createClassroom(adminOrg1, grade.id, 'Tenant A Classroom', 25);

    for (const path of [`grades/${grade.id}`, `classrooms/${classroom.id}`]) {
      const read = await fetch(`${baseUrl}/api/v1/academic/${path}`, {
        headers: { Authorization: `Bearer ${adminOrg2}` },
      });
      assert.equal(read.status, 404);
      const update = await fetch(`${baseUrl}/api/v1/academic/${path}`, {
        method: 'PUT', headers: jsonHeaders(adminOrg2), body: JSON.stringify({ name: 'Cross tenant mutation' }),
      });
      assert.equal(update.status, 404);
      const remove = await fetch(`${baseUrl}/api/v1/academic/${path}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${adminOrg2}` },
      });
      assert.equal(remove.status, 404);
    }

    const filtered = await fetch(`${baseUrl}/api/v1/academic/classrooms?gradeLevelId=${grade.id}`, {
      headers: { Authorization: `Bearer ${adminOrg2}` },
    });
    assert.equal(filtered.status, 200);
    assert.deepEqual(((await filtered.json()) as ApiData<ClassroomRecord[]>).data, []);

    const attach = await fetch(`${baseUrl}/api/v1/academic/classrooms`, {
      method: 'POST',
      headers: jsonHeaders(adminOrg2),
      body: JSON.stringify({ gradeLevelId: grade.id, name: 'Cross tenant classroom', capacity: 20 }),
    });
    assert.equal(attach.status, 400);
    assert.equal(((await attach.json()) as ErrorResponse).error, 'INVALID_GRADE_LEVEL');
  });

  it('validates grade sequence and classroom capacity on create and update', async () => {
    for (const sequenceOrder of [0, -1, 1.5, '', 'abc', 2147483648]) {
      const response = await fetch(`${baseUrl}/api/v1/academic/grades`, {
        method: 'POST', headers: jsonHeaders(adminOrg1), body: JSON.stringify({ name: 'Invalid Grade', sequenceOrder }),
      });
      assert.equal(response.status, 400);
      assert.equal(((await response.json()) as ErrorResponse).error, 'INVALID_SEQUENCE_ORDER');
    }

    const grade = await createGrade(adminOrg1, 'Validated Grade', 43);
    const invalidGradeUpdate = await fetch(`${baseUrl}/api/v1/academic/grades/${grade.id}`, {
      method: 'PUT', headers: jsonHeaders(adminOrg1), body: JSON.stringify({ sequenceOrder: 0 }),
    });
    assert.equal(invalidGradeUpdate.status, 400);

    for (const capacity of [0, -1, 1.5, '', 'abc', 2147483648]) {
      const response = await fetch(`${baseUrl}/api/v1/academic/classrooms`, {
        method: 'POST', headers: jsonHeaders(adminOrg1), body: JSON.stringify({ gradeLevelId: grade.id, name: 'Invalid Classroom', capacity }),
      });
      assert.equal(response.status, 400);
      assert.equal(((await response.json()) as ErrorResponse).error, 'INVALID_CAPACITY');
    }

    const classroom = await createClassroom(adminOrg1, grade.id, 'Validated Classroom', 26);
    const invalidClassUpdate = await fetch(`${baseUrl}/api/v1/academic/classrooms/${classroom.id}`, {
      method: 'PUT', headers: jsonHeaders(adminOrg1), body: JSON.stringify({ capacity: 0 }),
    });
    assert.equal(invalidClassUpdate.status, 400);
  });

  it('rejects moving a classroom to a grade owned by another tenant', async () => {
    const gradeOrg1 = await createGrade(adminOrg1, 'Move Source Grade', 44);
    const classroom = await createClassroom(adminOrg1, gradeOrg1.id, 'Move Source Classroom', 27);
    const gradeOrg2 = await createGrade(adminOrg2, 'Foreign Grade', 44);

    const move = await fetch(`${baseUrl}/api/v1/academic/classrooms/${classroom.id}`, {
      method: 'PUT',
      headers: jsonHeaders(adminOrg1),
      body: JSON.stringify({ gradeLevelId: gradeOrg2.id }),
    });
    assert.equal(move.status, 400);
    assert.equal(((await move.json()) as ErrorResponse).error, 'INVALID_GRADE_LEVEL');

    const read = await fetch(`${baseUrl}/api/v1/academic/classrooms/${classroom.id}`, {
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    assert.equal(read.status, 200);
    assert.equal(((await read.json()) as ApiData<ClassroomRecord>).data.gradeLevelId, gradeOrg1.id);
  });

  it('does not delete a grade that still owns classrooms', async () => {
    const grade = await createGrade(adminOrg1, 'Protected Grade', 45);
    const classroom = await createClassroom(adminOrg1, grade.id, 'Protected Classroom', 28);

    const remove = await fetch(`${baseUrl}/api/v1/academic/grades/${grade.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    assert.equal(remove.status, 409);
    assert.equal(((await remove.json()) as ErrorResponse).error, 'GRADE_HAS_CLASSROOMS');

    const gradeRead = await fetch(`${baseUrl}/api/v1/academic/grades/${grade.id}`, {
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    assert.equal(gradeRead.status, 200);
    const classroomRead = await fetch(`${baseUrl}/api/v1/academic/classrooms/${classroom.id}`, {
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    assert.equal(classroomRead.status, 200);
  });
});
