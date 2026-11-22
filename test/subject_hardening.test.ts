import type { Server } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

type AuthResponse = { token: string };
type ApiData<T> = { data: T };
type ErrorResponse = { error: string };
type SubjectRecord = { id: string; name: string; code: string; description?: string };

describe('Subject API hardening', () => {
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

  const createSubject = async (token: string, name: string, code: string): Promise<SubjectRecord> => {
    const response = await fetch(`${baseUrl}/api/v1/academic/subjects`, {
      method: 'POST',
      headers: jsonHeaders(token),
      body: JSON.stringify({ name, code, description: 'Subject hardening regression' }),
    });
    assert.equal(response.status, 201);
    return ((await response.json()) as ApiData<SubjectRecord>).data;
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
    const subject = await createSubject(adminOrg1, 'Hardening Subject', 'HARD-101');
    for (const token of [teacherOrg1, studentOrg1]) {
      const create = await fetch(`${baseUrl}/api/v1/academic/subjects`, {
        method: 'POST', headers: jsonHeaders(token), body: JSON.stringify({ name: 'Forbidden', code: 'NOPE' }),
      });
      assert.equal(create.status, 403);
      const update = await fetch(`${baseUrl}/api/v1/academic/subjects/${subject.id}`, {
        method: 'PUT', headers: jsonHeaders(token), body: JSON.stringify({ name: 'Forbidden update' }),
      });
      assert.equal(update.status, 403);
      const remove = await fetch(`${baseUrl}/api/v1/academic/subjects/${subject.id}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(remove.status, 403);
    }
  });

  it('prevents cross-tenant reads, updates, and deletes', async () => {
    const subject = await createSubject(adminOrg1, 'Tenant A Subject', 'TEN-A');
    const read = await fetch(`${baseUrl}/api/v1/academic/subjects/${subject.id}`, {
      headers: { Authorization: `Bearer ${adminOrg2}` },
    });
    assert.equal(read.status, 404);
    const update = await fetch(`${baseUrl}/api/v1/academic/subjects/${subject.id}`, {
      method: 'PUT', headers: jsonHeaders(adminOrg2), body: JSON.stringify({ name: 'Cross tenant' }),
    });
    assert.equal(update.status, 404);
    const remove = await fetch(`${baseUrl}/api/v1/academic/subjects/${subject.id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${adminOrg2}` },
    });
    assert.equal(remove.status, 404);
  });

  it('normalizes codes and rejects duplicate codes within one organization', async () => {
    const first = await createSubject(adminOrg1, 'Mathematics', ' harden-101 ');
    assert.equal(first.code, 'HARDEN-101');
    const duplicate = await fetch(`${baseUrl}/api/v1/academic/subjects`, {
      method: 'POST', headers: jsonHeaders(adminOrg1), body: JSON.stringify({ name: 'Duplicate', code: 'harden-101' }),
    });
    assert.equal(duplicate.status, 409);
    assert.equal(((await duplicate.json()) as ErrorResponse).error, 'SUBJECT_CODE_EXISTS');
    const otherTenant = await fetch(`${baseUrl}/api/v1/academic/subjects`, {
      method: 'POST', headers: jsonHeaders(adminOrg2), body: JSON.stringify({ name: 'Allowed elsewhere', code: 'HARDEN-101' }),
    });
    assert.equal(otherTenant.status, 201);
  });

  it('rejects blank names and codes on create and update', async () => {
    for (const payload of [{ name: '', code: 'VALID' }, { name: 'Valid', code: '' }, { name: '   ', code: 'VALID' }, { name: 'Valid', code: '   ' }]) {
      const response = await fetch(`${baseUrl}/api/v1/academic/subjects`, {
        method: 'POST', headers: jsonHeaders(adminOrg1), body: JSON.stringify(payload),
      });
      assert.equal(response.status, 400);
    }
    const subject = await createSubject(adminOrg1, 'Valid Subject', 'VALID-1');
    for (const payload of [{ name: '' }, { code: '' }, { name: '   ' }, { code: '   ' }]) {
      const response = await fetch(`${baseUrl}/api/v1/academic/subjects/${subject.id}`, {
        method: 'PUT', headers: jsonHeaders(adminOrg1), body: JSON.stringify(payload),
      });
      assert.equal(response.status, 400);
    }
  });

  it('does not delete a subject that is still referenced by academic data', async () => {
    const subjects = await fetch(`${baseUrl}/api/v1/academic/subjects`, {
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    assert.equal(subjects.status, 200);
    const existing = ((await subjects.json()) as ApiData<SubjectRecord[]>).data;
    assert.ok(existing.length > 0);
    const referenced = existing[0];

    const remove = await fetch(`${baseUrl}/api/v1/academic/subjects/${referenced.id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    assert.equal(remove.status, 409);
    assert.equal(((await remove.json()) as ErrorResponse).error, 'SUBJECT_IN_USE');

    const read = await fetch(`${baseUrl}/api/v1/academic/subjects/${referenced.id}`, {
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    assert.equal(read.status, 200);
  });
});
