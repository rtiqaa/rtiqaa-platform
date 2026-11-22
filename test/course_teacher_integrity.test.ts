import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import { createApp } from '../server.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { db } from '../server/platform/db.ts';

describe('Academic core integrity: course teacher assignments', () => {
  let server: any;
  let baseUrl = '';
  let adminToken = '';

  async function readCourse() {
    const response = await fetch(`${baseUrl}/api/v1/courses/crs_horizon_math_10a`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(response.status, 200);
    return (await response.json()).data;
  }

  beforeEach(async () => {
    db.resetData();
    const login = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona: 'admin', tenantSlug: 'horizon' }),
    });
    assert.strictEqual(login.status, 200);
    adminToken = (await login.json()).token;
    assert.ok(adminToken);
  });

  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_2026';
    const app = await createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
        resolve();
      });
    });


  });

  after(async () => {
    if (server) {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool();
  });

  it('rejects reassigning a course to a student', async () => {
    const original = await readCourse();
    const res = await fetch(`${baseUrl}/api/v1/courses/crs_horizon_math_10a`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ teacherId: 'usr_horizon_s_omar' }),
    });

    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.success, false);
    assert.strictEqual(data.error, 'INVALID_TEACHER');
    assert.strictEqual((await readCourse()).teacherId, original.teacherId);
  });

  it('allows reassigning a course to another teacher in the same school', async () => {
    const res = await fetch(`${baseUrl}/api/v1/courses/crs_horizon_math_10a`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ teacherId: 'usr_horizon_t_sarah' }),
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.data.teacherId, 'usr_horizon_t_sarah');
    assert.strictEqual((await readCourse()).teacherId, 'usr_horizon_t_sarah');
  });

  it('rejects an inactive teacher without changing the stored assignment', async () => {
    const original = await readCourse();
    db.updateUser('usr_horizon_t_sarah', undefined, { isActive: false });
    const response = await fetch(`${baseUrl}/api/v1/courses/crs_horizon_math_10a`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ teacherId: 'usr_horizon_t_sarah' }),
    });
    assert.strictEqual(response.status, 400);
    assert.strictEqual((await response.json()).error, 'INVALID_TEACHER');
    assert.strictEqual((await readCourse()).teacherId, original.teacherId);
  });

  it('rejects a suspended teaching membership without changing the stored assignment', async () => {
    const original = await readCourse();
    const membership = db.getMembership('usr_horizon_t_sarah', original.organizationId)!;
    db.updateMembership(membership.id, { status: 'SUSPENDED' });
    const response = await fetch(`${baseUrl}/api/v1/courses/crs_horizon_math_10a`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ teacherId: 'usr_horizon_t_sarah' }),
    });
    assert.strictEqual(response.status, 400);
    assert.strictEqual((await response.json()).error, 'INVALID_TEACHER');
    assert.strictEqual((await readCourse()).teacherId, original.teacherId);
  });

  it('uses the teaching membership when the primary school and legacy role differ', async () => {
    const original = await readCourse();
    const teacher = db.createUser({
      organizationId: 'org_elite_002', email: 'multi-school-teacher@example.test',
      fullName: 'Multi-school teacher', role: 'STUDENT', isActive: true,
    });
    db.addMembership({ userId: teacher.id, organizationId: original.organizationId, role: 'TEACHER', status: 'ACTIVE', isDefault: false });
    const response = await fetch(`${baseUrl}/api/v1/courses/crs_horizon_math_10a`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ teacherId: teacher.id }),
    });
    assert.strictEqual(response.status, 200);
    const saved = await readCourse();
    assert.strictEqual(saved.teacherId, teacher.id);
    assert.strictEqual(saved.teacherName, teacher.fullName);
  });
});
