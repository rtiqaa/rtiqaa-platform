import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import { generateToken, platformAuthMiddleware, requireOrg } from '../server/platform/auth.ts';
import { withIdentityRepository } from '../server/platform/identity/index.ts';
import { PostgresIdentityRepository, type IdentityPool } from '../server/platform/identity/postgresRepository.ts';
import { userRouter } from '../server/platform/routes/userRoutes.ts';
import type { User, UserRole } from '../server/platform/types.ts';

describe('SIS administrative user directory authorization (embedded PostgreSQL)', () => {
  let sql: PGlite;
  let repo: PostgresIdentityRepository;
  let server: Server;
  let base: string;
  let orgA: string;
  let orgB: string;
  let admin: User;
  let foreignAdmin: User;
  let student: User;
  let parent: User;
  let teacher: User;
  let platformAdmin: User;
  let personal: User;
  let sequence = 0;

  const actor = (role: UserRole, organizationId?: string) => repo.createUser({
    email: `directory-${++sequence}@example.test`, fullName: `Directory User ${sequence}`,
    role, organizationId, isActive: true, phone: '+967700000001',
    studentIdNumber: role === 'STUDENT' ? 'SIS-PRIVATE-001' : undefined,
    passwordHash: 'private-hash-must-not-be-returned',
  });
  const token = (user: User, organizationId = user.organizationId) => generateToken(user, organizationId);
  async function request(bearer?: string, suffix = '', headers: Record<string, string> = {}) {
    const response = await fetch(`${base}/users${suffix}`, {
      headers: { ...headers, ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    });
    return { status: response.status, body: await response.json() };
  }
  function denied(response: Awaited<ReturnType<typeof request>>, status = 403) {
    assert.equal(response.status, status);
    assert.equal(response.body.success, false);
    assert.equal(Object.hasOwn(response.body, 'data'), false);
    assert.ok(!JSON.stringify(response.body).includes('directory-'));
    assert.ok(!JSON.stringify(response.body).includes('SIS-PRIVATE-001'));
  }

  before(async () => {
    sql = new PGlite({ extensions: { uuid_ossp, vector } });
    for (const path of ['src/db/schema.sql', 'src/db/migrations/002_universal_identity_and_sis.sql', 'src/db/migrations/003_durable_identity.sql']) {
      await sql.exec(fs.readFileSync(path, 'utf8').replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, ''));
    }
    // Transport adapter only: all repository queries execute against real SQL.
    // Requests are sequential; no claim about native pool concurrency is made.
    const query = async (text: string, params?: unknown[]) => {
      const result = await sql.query(text, params);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    };
    const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as IdentityPool;
    repo = new PostgresIdentityRepository(() => pool);
    const organization = (slug: string) => repo.createOrganization({
      slug, name: slug, countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar', isActive: true,
    });
    orgA = (await organization('sis-directory-a')).id;
    orgB = (await organization('sis-directory-b')).id;
    admin = await actor('ORG_ADMIN', orgA);
    foreignAdmin = await actor('ORG_ADMIN', orgB);
    student = await actor('STUDENT', orgA);
    parent = await actor('PARENT', orgA);
    teacher = await actor('TEACHER', orgA);
    platformAdmin = await actor('SUPER_ADMIN');
    personal = await actor('GUEST');
    const app = express();
    app.use((req, res, next) => withIdentityRepository(repo, () => platformAuthMiddleware(req, res, next)));
    app.use('/users', requireOrg, userRouter);
    server = await new Promise<Server>(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    await sql?.close();
  });

  for (const role of ['STUDENT', 'PARENT', 'TEACHER'] as const) {
    it(`denies ${role} the directory and filtered directory without exposing records`, async () => {
      const user = { STUDENT: student, PARENT: parent, TEACHER: teacher }[role];
      for (const suffix of ['', '?role=STUDENT', `?search=${encodeURIComponent(student.email)}`, '?classroomId=unknown']) {
        const response = await request(token(user), suffix);
        denied(response);
        assert.equal(response.body.error, 'FORBIDDEN');
      }
    });
  }
  it('requires authentication and organization context', async () => {
    denied(await request(undefined, '', { 'x-tenant-id': orgA }), 401);
    denied(await request(token(personal), '', { 'x-tenant-id': orgA }));
    denied(await request(generateToken(admin, undefined, undefined, undefined, 'PERSONAL')));
  });
  it('preserves administrator search, role filters, DTO and tenant isolation', async () => {
    const all = await request(token(admin));
    assert.equal(all.status, 200);
    assert.deepEqual(new Set(all.body.data.map((u: User) => u.id)), new Set([admin.id, student.id, parent.id, teacher.id]));
    assert.ok(all.body.data.every((u: User) => !Object.hasOwn(u, 'passwordHash')));
    const filtered = await request(token(admin), `?role=STUDENT&search=${encodeURIComponent(student.email)}`);
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.data.length, 1);
    assert.equal(filtered.body.data[0].id, student.id);
    assert.equal(filtered.body.data[0].phone, student.phone);
    assert.equal(filtered.body.data[0].studentIdNumber, student.studentIdNumber);
    assert.deepEqual((await request(token(admin), '?classroomId=unknown')).body.data, []);
  });
  it('does not let a tenant header or query select a foreign directory', async () => {
    const response = await request(token(foreignAdmin), `?organizationId=${orgA}`, { 'x-tenant-id': orgA, 'x-tenant-slug': 'sis-directory-a' });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.data.map((u: User) => u.id), [foreignAdmin.id]);
    denied(await request(token(foreignAdmin, orgA)));
  });
  it('allows a global super-admin in an explicit school context', async () => {
    const response = await request(token(platformAdmin, orgA));
    assert.equal(response.status, 200);
    assert.ok(response.body.data.some((u: User) => u.id === student.id));
    assert.ok(response.body.data.every((u: User) => u.id !== foreignAdmin.id));
  });
  it('uses current membership role instead of the stale administrative token role', async () => {
    const user = await actor('ORG_ADMIN', orgA);
    const oldToken = token(user);
    assert.equal((await request(oldToken)).status, 200);
    const membership = (await repo.getMembership(user.id, orgA))!;
    await repo.updateMembership(membership.id, { role: 'TEACHER' }, orgA);
    denied(await request(oldToken));
  });
  for (const status of ['SUSPENDED', 'REVOKED'] as const) {
    it(`denies a stale admin token after membership becomes ${status}`, async () => {
      const user = await actor('ORG_ADMIN', orgA);
      const oldToken = token(user);
      const membership = (await repo.getMembership(user.id, orgA))!;
      await repo.updateMembership(membership.id, { status }, orgA);
      denied(await request(oldToken));
    });
  }
  it('does not carry administrator privilege into a second-school student membership', async () => {
    const user = await actor('ORG_ADMIN', orgA);
    await repo.addMembership({ userId: user.id, organizationId: orgB, role: 'STUDENT', status: 'ACTIVE', isDefault: false });
    assert.equal((await request(token(user, orgA))).status, 200);
    denied(await request(token(user, orgB)));
  });
});
