import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { academicPersistence } from '../server/platform/academicPersistence.ts';
import { db } from '../server/platform/db.ts';
import type { Assessment, Course } from '../server/platform/types.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

describe('Academic structure deletion integrity', () => {
  let server: Server | undefined;
  let baseUrl = '';
  let adminToken = '';

  const demoToken = async (persona: string, tenantSlug = 'horizon') => {
    const login = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona, tenantSlug }),
    });
    assert.equal(login.status, 200);
    return ((await login.json()) as { token: string }).token;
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
    adminToken = await demoToken('admin');
  });

  it('rejects deleting a grade that still owns classrooms and preserves the classroom', async () => {
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` };
    const gradeResponse = await fetch(`${baseUrl}/api/v1/academic/grades`, {
      method: 'POST', headers, body: JSON.stringify({ name: 'Integrity Grade', sequenceOrder: 12 }),
    });
    assert.equal(gradeResponse.status, 201);
    const grade = ((await gradeResponse.json()) as { data: { id: string } }).data;
    const classroomResponse = await fetch(`${baseUrl}/api/v1/academic/classrooms`, {
      method: 'POST', headers, body: JSON.stringify({ name: 'Integrity Section', gradeLevelId: grade.id, capacity: 25 }),
    });
    assert.equal(classroomResponse.status, 201);
    const classroom = ((await classroomResponse.json()) as { data: { id: string } }).data;
    const deleteResponse = await fetch(`${baseUrl}/api/v1/academic/grades/${grade.id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(deleteResponse.status, 409);
    assert.equal(((await deleteResponse.json()) as { error: string }).error, 'GRADE_HAS_CLASSROOMS');
    const classroomsResponse = await fetch(`${baseUrl}/api/v1/academic/classrooms?gradeLevelId=${grade.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(classroomsResponse.status, 200);
    const classrooms = ((await classroomsResponse.json()) as { data: Array<{ id: string }> }).data;
    assert.ok(classrooms.some((item) => item.id === classroom.id));
  });

  it('rejects deleting an academic year that still owns terms and preserves the term', async () => {
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` };
    const yearResponse = await fetch(`${baseUrl}/api/v1/academic/years`, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'Integrity Year', startDate: '2030-01-01', endDate: '2030-12-31' }),
    });
    assert.equal(yearResponse.status, 201);
    const year = ((await yearResponse.json()) as { data: { id: string } }).data;
    const termResponse = await fetch(`${baseUrl}/api/v1/academic/terms`, {
      method: 'POST', headers,
      body: JSON.stringify({ academicYearId: year.id, name: 'Integrity Term', startDate: '2030-01-01', endDate: '2030-06-30' }),
    });
    assert.equal(termResponse.status, 201);
    const term = ((await termResponse.json()) as { data: { id: string } }).data;
    const deleteResponse = await fetch(`${baseUrl}/api/v1/academic/years/${year.id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(deleteResponse.status, 409);
    assert.equal(((await deleteResponse.json()) as { error: string }).error, 'ACADEMIC_YEAR_HAS_TERMS');
    const termsResponse = await fetch(`${baseUrl}/api/v1/academic/terms?yearId=${year.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(termsResponse.status, 200);
    const terms = ((await termsResponse.json()) as { data: Array<{ id: string }> }).data;
    assert.ok(terms.some((item) => item.id === term.id));
  });

  it('rejects deleting term, subject, or classroom while a course still references it', async () => {
    const originalGetCourses = academicPersistence.getCourses;
    const dependentCourse: Course = {
      id: 'course-dependent', organizationId: 'org-dependent', subjectId: 'subject-dependent',
      termId: 'term-dependent', classroomId: 'classroom-dependent', title: 'Dependent course',
    };
    academicPersistence.getCourses = () => Promise.resolve([dependentCourse]);
    try {
      for (const [path, expectedError] of [
        ['terms/term-dependent', 'TERM_HAS_COURSES'],
        ['subjects/subject-dependent', 'SUBJECT_IN_USE'],
        ['classrooms/classroom-dependent', 'CLASSROOM_HAS_COURSES'],
      ] as const) {
        const response = await fetch(`${baseUrl}/api/v1/academic/${path}`, {
          method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(response.status, 409);
        assert.equal(((await response.json()) as { error: string }).error, expectedError);
      }
    } finally {
      academicPersistence.getCourses = originalGetCourses;
    }
  });

  it('rejects deleting a classroom with student enrollments even when it has no course', async () => {
    const targetClassroomId = 'class_horizon_10b';
    assert.equal(db.getCourses('org_horizon_001').some((course) => course.classroomId === targetClassroomId), false);
    const enrollmentsBefore = db.getStudentEnrollments('org_horizon_001', { classroomId: targetClassroomId });
    assert.ok(enrollmentsBefore.length > 0);
    const response = await fetch(`${baseUrl}/api/v1/academic/classrooms/${targetClassroomId}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(response.status, 409);
    assert.equal(((await response.json()) as { error: string }).error, 'CLASSROOM_HAS_ENROLLMENTS');
    assert.ok(db.getClassroomById(targetClassroomId, 'org_horizon_001'));
    assert.equal(db.getStudentEnrollments('org_horizon_001', { classroomId: targetClassroomId }).length, enrollmentsBefore.length);
  });

  it('rejects deleting academic structure that still has assessment history even without courses', async () => {
    const originalGetCourses = academicPersistence.getCourses;
    const originalGetAssessments = db.getAssessments.bind(db);
    const assessment: Assessment = {
      id: 'assessment-history', organizationId: 'org_horizon_001', courseId: 'removed-course',
      subjectId: 'subject-history', classroomId: 'classroom-history', termId: 'term-history',
      academicYearId: 'year-history', title: 'Historical assessment', category: 'EXAM', maxScore: 100,
      status: 'CLOSED', createdAt: '2029-01-01T00:00:00.000Z', updatedAt: '2029-01-01T00:00:00.000Z',
    };
    academicPersistence.getCourses = () => Promise.resolve([]);
    db.getAssessments = (() => [assessment]) as typeof db.getAssessments;
    try {
      for (const [path, expectedError] of [
        ['years/year-history', 'ACADEMIC_YEAR_HAS_ASSESSMENTS'],
        ['terms/term-history', 'TERM_HAS_ASSESSMENTS'],
        ['subjects/subject-history', 'SUBJECT_HAS_ASSESSMENTS'],
        ['classrooms/classroom-history', 'CLASSROOM_HAS_ASSESSMENTS'],
      ] as const) {
        const response = await fetch(`${baseUrl}/api/v1/academic/${path}`, {
          method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(response.status, 409);
        assert.equal(((await response.json()) as { error: string }).error, expectedError);
      }
    } finally {
      academicPersistence.getCourses = originalGetCourses;
      db.getAssessments = originalGetAssessments;
    }
  });

  it('does not let assessment history from another tenant block the current tenant', async () => {
    const originalGetCourses = academicPersistence.getCourses;
    const originalGetAssessments = db.getAssessments.bind(db);
    const foreignAssessment: Assessment = {
      id: 'assessment-foreign', organizationId: 'org_elite_002', courseId: 'removed-course',
      subjectId: 'subject-cross-tenant', title: 'Foreign assessment', category: 'EXAM', maxScore: 100,
      status: 'CLOSED', createdAt: '2029-01-01T00:00:00.000Z', updatedAt: '2029-01-01T00:00:00.000Z',
    };
    academicPersistence.getCourses = () => Promise.resolve([]);
    db.getAssessments = ((organizationId: string) =>
      organizationId === foreignAssessment.organizationId ? [foreignAssessment] : []) as typeof db.getAssessments;
    try {
      const response = await fetch(`${baseUrl}/api/v1/academic/subjects/subject-cross-tenant`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.notEqual(response.status, 409);
    } finally {
      academicPersistence.getCourses = originalGetCourses;
      db.getAssessments = originalGetAssessments;
    }
  });

  it('does not let non-admin roles bypass academic deletion authorization', async () => {
    const teacherToken = await demoToken('teacher');
    const response = await fetch(`${baseUrl}/api/v1/academic/grades/grd_horizon_g11`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${teacherToken}` },
    });
    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as { error: string }).error, 'FORBIDDEN');
    assert.ok(db.getGradeLevelById('grd_horizon_g11', 'org_horizon_001'));
  });

  it('keeps academic deletion tenant-scoped even when another tenant has the same resource id', async () => {
    const eliteAdminToken = await demoToken('admin', 'elite');
    const horizonGrade = db.getGradeLevelById('grd_horizon_g11', 'org_horizon_001');
    assert.ok(horizonGrade);
    const response = await fetch(`${baseUrl}/api/v1/academic/grades/grd_horizon_g11`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${eliteAdminToken}` },
    });
    assert.equal(response.status, 404);
    assert.equal(((await response.json()) as { error: string }).error, 'NOT_FOUND');
    assert.ok(db.getGradeLevelById('grd_horizon_g11', 'org_horizon_001'));
  });
});