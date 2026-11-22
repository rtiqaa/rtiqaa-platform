import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import express from 'express';
import { db } from '../server/platform/db.ts';
import { academicRouter } from '../server/platform/routes/academicRoutes.ts';
import { generateToken, platformAuthMiddleware, type PlatformRequest } from '../server/platform/auth.ts';

process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'synthetic-academic-route-regression-secret';

beforeEach(() => db.resetData());

const organizationId = 'org_horizon_001';
const userIds = {
  admin: 'usr_horizon_admin',
  teacher: 'usr_horizon_teacher',
  student: 'usr_horizon_s_omar',
  parent: 'usr_horizon_p_khalid',
} as const;

const tokenFor = (persona: keyof typeof userIds): string => {
  const user = db.getUserById(userIds[persona]);
  assert.ok(user);
  const membership = db.getMembership(user.id, organizationId);
  assert.ok(membership);
  return generateToken(user, organizationId, membership.role, membership.id, 'ORGANIZATION');
};

// Invoke the actual Express router and auth middleware in process: no listening port or provider is required.
interface AcademicReply { error?: string; data: { id: string;[key: string]: unknown }; }

const request = (method: string, path: string, token?: string, body: Record<string, unknown> = {}) =>
  new Promise<{ status: number; body: AcademicReply }>((resolve, reject) => {
    const url = new URL(path, 'https://synthetic.invalid');
    const req = Object.assign(Object.create(express.request), {
      method, url: path, originalUrl: path, body,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      query: Object.fromEntries(url.searchParams),
    }) as PlatformRequest;
    const res = Object.assign(Object.create(express.response), {
      statusCode: 200,
      status(code: number) { this.statusCode = code; return this; },
      json(value: AcademicReply) { resolve({ status: this.statusCode, body: value }); return this; },
    }) as express.Response;
    const finish: express.NextFunction = (error?: unknown) => reject(error || new Error('Unexpected router fallthrough'));
    platformAuthMiddleware(req, res, () => academicRouter(req, res, finish)).catch(reject);
  });

const createYear = async () => {
  const result = await request('POST', '/years', tokenFor('admin'), {
    name: 'Synthetic academic year', startDate: '2030-01-01', endDate: '2030-12-31',
  });
  assert.equal(result.status, 201);
  return result.body.data;
};

test('academic router rejects anonymous and personal-context requests', async () => {
  assert.equal((await request('GET', '/grades')).status, 401);
  const user = db.getUserById(userIds.admin);
  assert.ok(user);
  const personalToken = generateToken(user, undefined, undefined, undefined, 'PERSONAL');
  assert.equal((await request('GET', '/grades', personalToken)).status, 403);
});

test('academic router accepts an active membership and denies an invalid explicit membership', async () => {
  assert.equal((await request('GET', '/grades', tokenFor('admin'))).status, 200);
  const user = db.getUserById(userIds.admin);
  assert.ok(user);
  const invalidToken = generateToken(user, organizationId, 'ORG_ADMIN', 'synthetic-missing-membership', 'ORGANIZATION');
  assert.equal((await request('GET', '/grades', invalidToken)).status, 403);
});

test('academic authentication rejects a membership with mismatched tenant claims', async () => {
  const user = db.getUserById(userIds.admin);
  assert.ok(user);
  const membership = db.getMembership(user.id, organizationId);
  assert.ok(membership);
  const token = generateToken(user, 'synthetic-other-organization', 'ORG_ADMIN', membership.id, 'ORGANIZATION');
  assert.equal((await request('GET', '/years', token)).status, 403);
});

test('academic authentication rejects an explicitly revoked membership without legacy fallback', async () => {
  const token = tokenFor('admin');
  const membership = db.getMembership(userIds.admin, organizationId);
  assert.ok(membership);
  db.removeMembership(membership.id, organizationId);
  assert.equal((await request('GET', '/years', token)).status, 403);
});

test('legacy organization tokens continue resolving an active membership', async () => {
  const user = db.getUserById(userIds.admin);
  assert.ok(user);
  const token = generateToken(user, organizationId, 'ORG_ADMIN', undefined, 'ORGANIZATION');
  assert.equal((await request('GET', '/years', token)).status, 200);
});

test('all academic mutation groups reject a student role', async () => {
  for (const path of ['/years', '/terms', '/grades', '/classrooms', '/subjects', '/teacher-assignments', '/enrollments', '/parent-links']) {
    assert.equal((await request('POST', path, tokenFor('student'), {})).status, 403, path);
  }
});

test('grade numeric validation preserves accepted values and rejects coercion traps', async () => {
  for (const sequenceOrder of [null, true, false, '', ' ', 0, -1, 1.5, 'no', 2147483648, {}, []]) {
    const result = await request('POST', '/grades', tokenFor('admin'), { name: 'Synthetic grade', sequenceOrder });
    assert.equal(result.status, 400, JSON.stringify(sequenceOrder));
    assert.equal(result.body.error, 'INVALID_SEQUENCE_ORDER');
  }
  for (const sequenceOrder of [undefined, 1, '2', 2147483647]) {
    const result = await request('POST', '/grades', tokenFor('admin'), { name: ' Synthetic grade ', sequenceOrder });
    assert.equal(result.status, 201);
    assert.equal(result.body.data.name, 'Synthetic grade');
    assert.equal(result.body.data.sequenceOrder, sequenceOrder === undefined ? 1 : Number(sequenceOrder));
  }
});

test('academic years preserve date validation and partial update behavior', async () => {
  const token = tokenFor('admin');
  for (const startDate of ['2030-02-30', '0000-01-01', '2030-1-01', '2031-01-01']) {
    const result = await request('POST', '/years', token, { name: 'Synthetic year', startDate, endDate: '2030-12-31' });
    assert.equal(result.status, 400, startDate);
    assert.equal(result.body.error, 'INVALID_YEAR_DATES');
  }
  const year = await createYear();
  const update = await request('PUT', `/years/${year.id}`, token, { name: 'Updated synthetic year' });
  assert.equal(update.status, 200);
  assert.equal(update.body.data.startDate, '2030-01-01');
  assert.equal(update.body.data.endDate, '2030-12-31');
});

test('terms stay inside their academic year on create and update', async () => {
  const year = await createYear();
  const token = tokenFor('admin');
  const input = { name: 'Synthetic term', academicYearId: year.id, startDate: '2030-02-01', endDate: '2030-04-30' };
  const outside = await request('POST', '/terms', token, { ...input, endDate: '2031-01-01' });
  assert.equal(outside.body.error, 'TERM_OUTSIDE_ACADEMIC_YEAR');
  const term = await request('POST', '/terms', token, input);
  assert.equal(term.status, 201);
  const update = await request('PUT', `/terms/${term.body.data.id}`, token, { startDate: '2029-12-31' });
  assert.equal(update.status, 400);
  assert.equal(update.body.error, 'TERM_OUTSIDE_ACADEMIC_YEAR');
  assert.equal((await request('PUT', `/years/${year.id}`, token, { startDate: '2030-03-01' })).body.error, 'YEAR_CONTAINS_TERMS');
});

test('subject input normalization and empty-code rejection remain intact', async () => {
  const token = tokenFor('admin');
  const result = await request('POST', '/subjects', token, { name: ' Synthetic subject ', code: ' synthetic-code ' });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.code, 'SYNTHETIC-CODE');
  assert.equal((await request('PUT', `/subjects/${result.body.data.id}`, token, { code: ' ' })).status, 400);
});

test('student and parent requests cannot select another person in scoped reads', async () => {
  const student = await request('GET', '/enrollments?studentId=synthetic-other-student', tokenFor('student'));
  assert.equal(student.status, 403);
  const parent = await request('GET', '/parent-links?parentId=synthetic-other-parent', tokenFor('parent'));
  assert.equal(parent.status, 403);
  const parentEnrollments = await request('GET', '/enrollments?studentId=synthetic-other-student', tokenFor('parent'));
  assert.equal(parentEnrollments.status, 403);
});

test('teacher reads deny an unassigned classroom and an unrelated student', async () => {
  assert.equal((await request('GET', '/enrollments?classroomId=synthetic-unassigned-classroom', tokenFor('teacher'))).status, 403);
  assert.equal((await request('GET', '/parent-links?studentId=synthetic-unrelated-student', tokenFor('teacher'))).status, 403);
});

test('enrollment creation preserves validation precedence and memory persistence lifecycle', async () => {
  const token = tokenFor('admin');
  assert.equal((await request('POST', '/enrollments', token, { status: 'INVALID' })).body.error, 'MISSING_FIELDS');
  const year = await createYear();
  const classroom = db.getClassrooms(organizationId)[0];
  assert.ok(classroom);
  const input = { studentId: userIds.student, classroomId: classroom.id, academicYearId: year.id };
  assert.equal((await request('POST', '/enrollments', token, { ...input, status: 'INVALID' })).body.error, 'INVALID_STATUS');
  const created = await request('POST', '/enrollments', token, input);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal((await request('POST', '/enrollments', token, input)).status, 409);
  const changed = await request('PUT', `/enrollments/${created.body.data.id}`, token, { status: 'SUSPENDED', rollNumber: ' 23 ' });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.data.status, 'SUSPENDED');
  assert.equal(changed.body.data.rollNumber, '23');
  assert.equal((await request('DELETE', `/enrollments/${created.body.data.id}`, token)).status, 200);
  assert.equal((await request('DELETE', `/enrollments/${created.body.data.id}`, token)).status, 404);
});

test('suspended membership and stale authentication versions cannot access academic routes', async () => {
  const token = tokenFor('admin');
  const membership = db.getMembership(userIds.admin, organizationId);
  assert.ok(membership);
  db.updateMembership(membership.id, { status: 'SUSPENDED' }, organizationId);
  assert.equal((await request('GET', '/years', token)).status, 403);
  db.updateMembership(membership.id, { status: 'ACTIVE' }, organizationId);
  const user = db.getUserById(userIds.admin);
  assert.ok(user);
  db.updateUser(user.id, undefined, { authVersion: (user.authVersion || 0) + 1 });
  assert.equal((await request('GET', '/years', token)).status, 401);
});

test('super administrators retain explicit organization access without a membership', async () => {
  const user = db.createUser({ email: 'synthetic-global-admin@example.invalid', fullName: 'Synthetic global admin', role: 'SUPER_ADMIN', globalRole: 'SUPER_ADMIN', isActive: true });
  const token = generateToken(user, organizationId, 'SUPER_ADMIN', undefined, 'ORGANIZATION');
  assert.equal((await request('GET', '/years', token)).status, 200);
});

test('partial academic updates preserve omitted fields and accept explicit false', async () => {
  const year = await createYear();
  const token = tokenFor('admin');
  assert.equal((await request('PUT', `/years/${year.id}`, token, { isCurrent: false })).body.data.isCurrent, false);
  const grade = await request('POST', '/grades', token, { name: 'Synthetic preserved grade', sequenceOrder: 7 });
  const changedGrade = await request('PUT', `/grades/${grade.body.data.id}`, token, { name: 'Renamed synthetic grade' });
  assert.equal(changedGrade.body.data.sequenceOrder, 7);
  const classroom = await request('POST', '/classrooms', token, { gradeLevelId: grade.body.data.id, name: 'Synthetic classroom', capacity: 25 });
  const changedClassroom = await request('PUT', `/classrooms/${classroom.body.data.id}`, token, { name: 'Renamed classroom' });
  assert.equal(changedClassroom.body.data.capacity, 25);
  assert.equal(changedClassroom.body.data.gradeLevelId, grade.body.data.id);
});

test('teacher parent-link persistence failure returns SERVER_ERROR through the route catch', async context => {
  const { academicPersistence } = await import('../server/platform/academicPersistence.ts');
  const { academicParentLinksRoutes } = await import('../server/platform/routes/academicParentLinksRoutes.ts');
  const originalScope = academicPersistence.getTeacherAcademicScope;
  context.after(() => { academicPersistence.getTeacherAcademicScope = originalScope; });
  academicPersistence.getTeacherAcademicScope = () => Promise.reject(new Error('Synthetic scope failure'));
  const req = Object.assign(Object.create(express.request), {
    method: 'GET', url: '/', originalUrl: '/', query: {}, headers: { authorization: `Bearer ${tokenFor('teacher')}` },
  }) as PlatformRequest;
  let status = 200;
  let response: Record<string, unknown> | undefined;
  const res = Object.assign(Object.create(express.response), {
    status(code: number) { status = code; return this; },
    json(value: Record<string, unknown>) { response = value; return this; },
  }) as express.Response;
  await platformAuthMiddleware(req, res, () => undefined);
  const route = academicParentLinksRoutes.stack.find(layer => layer.route?.stack.some(handler => handler.method === 'get'))?.route;
  assert.ok(route);
  await route.stack[0].handle(req, res, () => undefined);
  assert.equal(status, 500);
  assert.equal(response?.error, 'SERVER_ERROR');
});
