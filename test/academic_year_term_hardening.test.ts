import type { Server } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

type AcademicRecord = {
  id: string;
  isCurrent: boolean;
};

type ApiData<T> = {
  data: T;
};

type AuthResponse = {
  token: string;
};

type ErrorResponse = {
  error: string;
};

describe('Academic year and term API hardening', () => {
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
    const body = (await response.json()) as AuthResponse;
    return body.token;
  };

  const createYear = async (token: string, name: string, isCurrent = false): Promise<AcademicRecord> => {
    const response = await fetch(`${baseUrl}/api/v1/academic/years`, {
      method: 'POST',
      headers: jsonHeaders(token),
      body: JSON.stringify({
        name,
        startDate: '2026-09-01',
        endDate: '2027-06-30',
        isCurrent,
      }),
    });
    assert.equal(response.status, 201);
    const body = (await response.json()) as ApiData<AcademicRecord>;
    return body.data;
  };

  const createTerm = async (
    token: string,
    academicYearId: string,
    name: string,
    isCurrent = false,
  ): Promise<AcademicRecord> => {
    const response = await fetch(`${baseUrl}/api/v1/academic/terms`, {
      method: 'POST',
      headers: jsonHeaders(token),
      body: JSON.stringify({
        academicYearId,
        name,
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isCurrent,
      }),
    });
    assert.equal(response.status, 201);
    const body = (await response.json()) as ApiData<AcademicRecord>;
    return body.data;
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

  it('blocks teacher and student mutations of academic years and terms', async () => {
    for (const token of [teacherOrg1, studentOrg1]) {
      const yearCreate = await fetch(`${baseUrl}/api/v1/academic/years`, {
        method: 'POST',
        headers: jsonHeaders(token),
        body: JSON.stringify({ name: 'Forbidden', startDate: '2026-09-01', endDate: '2027-06-30' }),
      });
      assert.equal(yearCreate.status, 403);

      const termCreate = await fetch(`${baseUrl}/api/v1/academic/terms`, {
        method: 'POST',
        headers: jsonHeaders(token),
        body: JSON.stringify({ academicYearId: 'year_forbidden', name: 'Forbidden', startDate: '2026-09-01', endDate: '2026-12-31' }),
      });
      assert.equal(termCreate.status, 403);
    }
  });

  it('prevents cross-tenant reads, updates, deletes, and term attachment', async () => {
    const year = await createYear(adminOrg1, 'Tenant A Year');
    const term = await createTerm(adminOrg1, year.id, 'Tenant A Term');

    for (const path of [`years/${year.id}`, `terms/${term.id}`]) {
      const read = await fetch(`${baseUrl}/api/v1/academic/${path}`, {
        headers: { Authorization: `Bearer ${adminOrg2}` },
      });
      assert.equal(read.status, 404);

      const update = await fetch(`${baseUrl}/api/v1/academic/${path}`, {
        method: 'PUT',
        headers: jsonHeaders(adminOrg2),
        body: JSON.stringify({ name: 'Cross tenant mutation' }),
      });
      assert.equal(update.status, 404);

      const remove = await fetch(`${baseUrl}/api/v1/academic/${path}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminOrg2}` },
      });
      assert.equal(remove.status, 404);
    }

    const attach = await fetch(`${baseUrl}/api/v1/academic/terms`, {
      method: 'POST',
      headers: jsonHeaders(adminOrg2),
      body: JSON.stringify({
        academicYearId: year.id,
        name: 'Cross tenant term',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
      }),
    });
    assert.equal(attach.status, 400);
    const error = (await attach.json()) as ErrorResponse;
    assert.equal(error.error, 'INVALID_YEAR');
  });

  it('keeps only one current academic year and one current term per organization through the API', async () => {
    const firstYear = await createYear(adminOrg1, 'Current Year A', true);
    const secondYear = await createYear(adminOrg1, 'Current Year B', true);

    const yearsResponse = await fetch(`${baseUrl}/api/v1/academic/years`, {
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    const years = (await yearsResponse.json()) as ApiData<AcademicRecord[]>;
    assert.equal(years.data.filter((year) => year.isCurrent).length, 1);
    assert.equal(years.data.find((year) => year.id === firstYear.id)?.isCurrent, false);
    assert.equal(years.data.find((year) => year.id === secondYear.id)?.isCurrent, true);

    const firstTerm = await createTerm(adminOrg1, secondYear.id, 'Current Term A', true);
    const secondTerm = await createTerm(adminOrg1, secondYear.id, 'Current Term B', true);
    const termsResponse = await fetch(`${baseUrl}/api/v1/academic/terms`, {
      headers: { Authorization: `Bearer ${adminOrg1}` },
    });
    const terms = (await termsResponse.json()) as ApiData<AcademicRecord[]>;
    assert.equal(terms.data.filter((term) => term.isCurrent).length, 1);
    assert.equal(terms.data.find((term) => term.id === firstTerm.id)?.isCurrent, false);
    assert.equal(terms.data.find((term) => term.id === secondTerm.id)?.isCurrent, true);
  });
});
