import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import pg from 'pg';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { identity } from '../server/platform/identity/index.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { registerSchoolFixture } from './helpers/registerSchool.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Identity repository selection when PostgreSQL is configured outside production', () => {
  let pglite: PGlite;
  let server: Server | undefined;
  let baseUrl: string;

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_2026';

    pglite = new PGlite({ extensions: { vector, uuid_ossp } });
    const stripExt = (sql: string) => sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '');
    await pglite.exec(stripExt(fs.readFileSync('src/db/schema.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/002_universal_identity_and_sis.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/003_durable_identity.sql', 'utf8')));

    const runQuery = async (text: string, params?: unknown[]) => {
      const normalized = text.trim().toUpperCase();
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
        await pglite.exec(normalized);
        return { rows: [], rowCount: 0 };
      }
      const res = await pglite.query(text, params);
      return { rows: res.rows, rowCount: res.rows.length || res.affectedRows || 0 };
    };

    (pg.Pool.prototype as any).query = function (text: string, params?: unknown[]) {
      return runQuery(text, params);
    };
    (pg.Pool.prototype as any).connect = async function () {
      return {
        query: (text: string, params?: unknown[]) => runQuery(text, params),
        release: () => {},
      };
    };
    (pg.Pool.prototype as any).end = async function () {};
  });

  after(async () => {
    if (server) {
      if (typeof (server as any).closeAllConnections === 'function') {
        (server as any).closeAllConnections();
      }
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closePostgresPool();
    pg.Pool.prototype.query = originalPoolQuery;
    pg.Pool.prototype.connect = originalPoolConnect;
    pg.Pool.prototype.end = originalPoolEnd;
    await pglite.close();
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('uses PostgreSQL for identity and academic/SIS persistence when DATABASE_URL is configured and NODE_ENV !== production', async () => {
    await closePostgresPool();
    db.resetData();
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_dev_regression';

    assert.notEqual(process.env.NODE_ENV, 'production');
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized when DATABASE_URL is configured');

    const app = await createApp();
    // Switch to development at runtime after createApp() so Vite HMR is not started,
    // proving both development and test modes use PostgreSQL when configured.
    process.env.NODE_ENV = 'development';
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const schoolRes = await registerSchoolFixture(`${baseUrl}/auth/register-school`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schoolName: 'Dev Postgres School',
        slug: `dev-pg-${suffix}`,
        adminName: 'Dev Principal',
        adminEmail: `principal-${suffix}@example.test`,
        password: 'DevPassword2026!',
        countryCode: 'YE',
      }),
    });
    assert.equal(schoolRes.status, 200);
    const school = await schoolRes.json();
    const orgId = school.organization.id as string;
    const adminToken = school.token as string;

    const yearRes = await fetch(`${baseUrl}/academic/years`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: '2026-2027',
        startDate: '2026-09-01',
        endDate: '2027-06-30',
        isCurrent: true,
      }),
    });
    const yearBody = await yearRes.json();
    const pgOrgCheck = await pglite.query<{ id: string }>('SELECT id FROM organizations WHERE id = $1', [orgId]);
    assert.equal(pgOrgCheck.rows.length, 1, `Organization ${orgId} created via identity must be persisted in PostgreSQL (POST /academic/years returned ${yearRes.status}: ${JSON.stringify(yearBody)})`);
    assert.equal(yearRes.status, 201, `Expected 201 when creating academic year in PostgreSQL, got ${yearRes.status}: ${JSON.stringify(yearBody)}`);
    assert.equal(yearBody.data.organizationId, orgId);

    const gradeRes = await fetch(`${baseUrl}/academic/grades`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Grade 10', sequenceOrder: 10 }),
    });
    assert.equal(gradeRes.status, 201);
    const gradeId = (await gradeRes.json()).data.id as string;

    const classroomRes = await fetch(`${baseUrl}/academic/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ academicYearId: yearBody.data.id, gradeLevelId: gradeId, name: '10-A', capacity: 30 }),
    });
    assert.equal(classroomRes.status, 201);
    const classroomId = (await classroomRes.json()).data.id as string;

    const studentRes = await fetch(`${baseUrl}/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        email: `student-${suffix}@example.test`,
        fullName: 'Persisted Dev Student',
        nationalId: `NAT-${suffix}`,
        dateOfBirth: '2011-04-15',
        gender: 'MALE',
        emergencyContactName: 'Guardian',
        emergencyContactPhone: '+967700000001',
        academicYearId: yearBody.data.id,
        classroomId,
      }),
    });
    const studentBody = await studentRes.json();
    assert.equal(studentRes.status, 201, `Expected 201 when creating student in PostgreSQL, got ${studentRes.status}: ${JSON.stringify(studentBody)}`);
    const studentId = studentBody.data.student.id as string;

    const pgStudentCheck = await pglite.query<{ student_id: string }>(
      'SELECT student_id FROM student_records WHERE organization_id = $1 AND student_id = $2',
      [orgId, studentId],
    );
    assert.equal(pgStudentCheck.rows.length, 1);
  });

  it('falls back to in-memory identity repository when PostgreSQL is not configured outside production', async () => {
    await closePostgresPool();
    delete process.env.DATABASE_URL;
    delete process.env.PGHOST;
    delete process.env.PGDATABASE;
    process.env.NODE_ENV = 'test';
    db.resetData();

    assert.equal(getPostgresPool(), null);

    const suffix = `${Date.now()}-mem`;
    const createdOrg = await identity.createOrganization({
      name: 'Memory Fallback School',
      slug: `memory-fallback-${suffix}`,
      countryCode: 'YE',
      timezone: 'Asia/Aden',
      locale: 'ar',
      isActive: true,
    });
    assert.ok(createdOrg.id);
    assert.equal(db.getOrganizationById(createdOrg.id)?.slug, `memory-fallback-${suffix}`);

    const pgOrgCheck = await pglite.query<{ id: string }>('SELECT id FROM organizations WHERE id = $1', [createdOrg.id]);
    assert.equal(pgOrgCheck.rows.length, 0);
  });
});
