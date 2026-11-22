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
import { dashboardRouter } from '../server/platform/routes/dashboardRoutes.ts';
import type { User, UserRole, Organization } from '../server/platform/types.ts';

describe('School settings persistence and authorization (embedded PostgreSQL)', () => {
  let sql: PGlite;
  let repo: PostgresIdentityRepository;
  let server: Server;
  let base: string;
  let orgA: Organization;
  let orgB: Organization;
  let adminA: User;
  let adminB: User;
  let teacherA: User;
  let studentA: User;
  let parentA: User;
  let superAdmin: User;
  let sequence = 0;

  const actor = (role: UserRole, organizationId?: string) =>
    repo.createUser({
      email: `settings-${++sequence}@example.test`,
      fullName: `Settings User ${sequence}`,
      role,
      organizationId,
      isActive: true,
      phone: `+96650000000${sequence}`,
      passwordHash: 'hash',
    });

  const token = (user: User, organizationId = user.organizationId) =>
    generateToken(user, organizationId);

  async function request(
    path: string,
    options: {
      method?: string;
      bearer?: string;
      body?: Record<string, unknown>;
      headers?: Record<string, string>;
    } = {},
  ) {
    const { method = 'GET', bearer, body, headers = {} } = options;
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  }

  before(async () => {
    sql = new PGlite({ extensions: { uuid_ossp, vector } });
    for (const path of [
      'src/db/schema.sql',
      'src/db/migrations/002_universal_identity_and_sis.sql',
      'src/db/migrations/003_durable_identity.sql',
    ]) {
      await sql.exec(
        fs.readFileSync(path, 'utf8').replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, ''),
      );
    }

    const query = async (text: string, params?: unknown[]) => {
      const result = await sql.query(text, params);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    };
    const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as IdentityPool;
    repo = new PostgresIdentityRepository(() => pool);

    orgA = await repo.createOrganization({
      slug: 'school-settings-org-a',
      name: 'مدرسة رواد المستقبل',
      countryCode: 'SA',
      timezone: 'Asia/Riyadh',
      locale: 'ar',
      isActive: true,
    });

    orgB = await repo.createOrganization({
      slug: 'school-settings-org-b',
      name: 'مدرسة القمة الأهلية',
      countryCode: 'AE',
      timezone: 'Asia/Dubai',
      locale: 'ar',
      isActive: true,
    });

    adminA = await actor('ORG_ADMIN', orgA.id);
    adminB = await actor('ORG_ADMIN', orgB.id);
    teacherA = await actor('TEACHER', orgA.id);
    studentA = await actor('STUDENT', orgA.id);
    parentA = await actor('PARENT', orgA.id);
    superAdmin = await actor('SUPER_ADMIN');

    const app = express();
    app.use(express.json());
    app.use((req, res, next) =>
      withIdentityRepository(repo, () => platformAuthMiddleware(req, res, next)),
    );
    app.use('/dashboard', requireOrg, dashboardRouter);

    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await sql?.close();
  });

  it('denies unauthenticated requests to read or update organization settings', async () => {
    const getRes = await request('/dashboard/organization');
    assert.equal(getRes.status, 401);
    assert.equal(getRes.body.success, false);

    const putRes = await request('/dashboard/organization', {
      method: 'PUT',
      body: { name: 'اسم جديد غير مصرح به' },
    });
    assert.equal(putRes.status, 401);
    assert.equal(putRes.body.success, false);
  });

  for (const nonAdmin of [
    { role: 'STUDENT', user: () => studentA },
    { role: 'TEACHER', user: () => teacherA },
    { role: 'PARENT', user: () => parentA },
  ] as const) {
    it(`denies ${nonAdmin.role} from updating organization settings (RBAC guard)`, async () => {
      const u = nonAdmin.user();
      const res = await request('/dashboard/organization', {
        method: 'PUT',
        bearer: token(u),
        body: { name: 'محاولة تعديل غير مصرح بها', countryCode: 'QA' },
      });

      assert.equal(res.status, 403);
      assert.equal(res.body.success, false);
      assert.equal(res.body.error, 'FORBIDDEN');

      // Verify that database was not modified
      const check = await sql.query<{ name: string; country_code: string }>(
        'SELECT name, country_code FROM organizations WHERE id=$1',
        [orgA.id],
      );
      assert.equal(check.rows[0]?.name, 'مدرسة رواد المستقبل');
      assert.equal(check.rows[0]?.country_code, 'SA');
    });
  }

  it('allows ORG_ADMIN to update school settings and persists them durably to PostgreSQL', async () => {
    const newName = 'مدارس الرواد العالمية المتطورة';
    const newCountry = 'YE';

    const putRes = await request('/dashboard/organization', {
      method: 'PUT',
      bearer: token(adminA),
      body: { name: newName, countryCode: newCountry },
    });

    assert.equal(putRes.status, 200);
    assert.equal(putRes.body.success, true);
    assert.equal(putRes.body.data.name, newName);
    assert.equal(putRes.body.data.countryCode, newCountry);

    // Verify GET /dashboard/organization reads the newly persisted data
    const getRes = await request('/dashboard/organization', {
      method: 'GET',
      bearer: token(adminA),
    });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.success, true);
    assert.equal(getRes.body.data.name, newName);
    assert.equal(getRes.body.data.countryCode, newCountry);

    // Direct SQL inspection proving durable PostgreSQL persistence
    const sqlCheck = await sql.query<{ id: string; name: string; country_code: string; updated_at: string }>(
      'SELECT id, name, country_code, updated_at FROM organizations WHERE id=$1',
      [orgA.id],
    );
    assert.equal(sqlCheck.rows.length, 1);
    assert.equal(sqlCheck.rows[0]?.name, newName);
    assert.equal(sqlCheck.rows[0]?.country_code, newCountry);
  });

  it('maintains tenant isolation and does not modify other organizations', async () => {
    // Check that Org B remains unchanged after Org A updates
    const orgBCheck = await sql.query<{ name: string; country_code: string }>(
      'SELECT name, country_code FROM organizations WHERE id=$1',
      [orgB.id],
    );
    assert.equal(orgBCheck.rows[0]?.name, 'مدرسة القمة الأهلية');
    assert.equal(orgBCheck.rows[0]?.country_code, 'AE');

    // Admin B updates Org B independently
    const resB = await request('/dashboard/organization', {
      method: 'PUT',
      bearer: token(adminB),
      body: { name: 'مدرسة القمة الدولية للغات', countryCode: 'OM' },
    });
    assert.equal(resB.status, 200);
    assert.equal(resB.body.data.name, 'مدرسة القمة الدولية للغات');
    assert.equal(resB.body.data.countryCode, 'OM');

    // Verify Org A was not affected by Org B update
    const orgACheck = await sql.query<{ name: string; country_code: string }>(
      'SELECT name, country_code FROM organizations WHERE id=$1',
      [orgA.id],
    );
    assert.equal(orgACheck.rows[0]?.name, 'مدارس الرواد العالمية المتطورة');
    assert.equal(orgACheck.rows[0]?.country_code, 'YE');
  });

  it('rejects invalid inputs with appropriate 400 error codes', async () => {
    const emptyNameRes = await request('/dashboard/organization', {
      method: 'PUT',
      bearer: token(adminA),
      body: { name: '   ' },
    });
    assert.equal(emptyNameRes.status, 400);
    assert.equal(emptyNameRes.body.error, 'INVALID_ORGANIZATION_NAME');

    const invalidCountryRes = await request('/dashboard/organization', {
      method: 'PUT',
      bearer: token(adminA),
      body: { countryCode: 'TOOLONG' },
    });
    assert.equal(invalidCountryRes.status, 400);
    assert.equal(invalidCountryRes.body.error, 'INVALID_COUNTRY_CODE');
  });

  it('logs audit action UPDATE_ORG_SETTINGS on successful update', async () => {
    const logsRes = await request('/dashboard/audit-logs', {
      method: 'GET',
      bearer: token(adminA),
    });
    assert.equal(logsRes.status, 200);
    assert.ok(Array.isArray(logsRes.body.data));
    const updateLogs = logsRes.body.data.filter(
      (log: { action: string }) => log.action === 'UPDATE_ORG_SETTINGS',
    );
    assert.ok(updateLogs.length >= 1, 'Audit log for UPDATE_ORG_SETTINGS must be present');
  });

  it('enforces that SchoolSettingsPage UI source calls real persistence API without fake timer saves', () => {
    const source = fs.readFileSync('src/platform/pages/SchoolSettingsPage.tsx', 'utf8');

    // Must call platformApi.updateOrganization
    assert.match(source, /platformApi\.updateOrganization\(/,
      'SchoolSettingsPage must invoke platformApi.updateOrganization to persist data');

    // Must call refreshUser to synchronize auth context
    assert.match(source, /refreshUser\(\)/,
      'SchoolSettingsPage must refresh user context after persisting changes');

    // Must load audit logs via platformApi.getAuditLogs
    assert.match(source, /platformApi\.getAuditLogs\(\)/,
      'SchoolSettingsPage must fetch audit logs from dedicated endpoint');

    // Must not simulate save with only setTimeout without API call
    assert.doesNotMatch(
      source,
      /const\s+handleSaveSettings\s*=\s*\([^\)]*\)\s*=>\s*\{\s*e\.preventDefault\(\);\s*setIsSaved\(true\);\s*setTimeout/,
      'SchoolSettingsPage must not use isolated setTimeout simulated save',
    );
  });
});
