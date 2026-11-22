import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing calendar integrity tests outside the disposable loopback test database');
  }
}

test('PostgreSQL calendar preserves referenced years and terms and rejects invalid boundaries', { skip: !connectionString, concurrency: false }, async () => {
  if (!connectionString) throw new Error('Isolated PostgreSQL test URL is required');
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = connectionString;
  const { academicPersistence: calendar } = await import('../server/platform/academicPersistence.ts');
  const { closePostgresPool } = await import('../src/db/postgres.ts');
  const pool = new pg.Pool({ connectionString });
  const suffix = randomUUID().replace(/-/g, '');
  const org = `calendar_integrity_${suffix}`;
  try {
    await pool.query('INSERT INTO organizations (id, slug, name) VALUES ($1, $2, $3)', [org, `calendar-${suffix}`, 'Calendar Integrity']);
    const year = await calendar.createAcademicYear({ organizationId: org, name: 'Year', startDate: '2026-01-01', endDate: '2026-12-31' });
    await assert.rejects(calendar.createAcademicYear({ organizationId: org, name: 'Invalid', startDate: '2026-12-31', endDate: '2026-01-01' }), /INVALID_YEAR_DATES/);
    const term = await calendar.createTerm({ organizationId: org, academicYearId: year.id, name: 'Term', startDate: '2026-02-01', endDate: '2026-06-30' });
    await assert.rejects(calendar.deleteAcademicYear(year.id, org), /ACADEMIC_YEAR_HAS_TERMS/);
    await assert.rejects(calendar.updateAcademicYear(year.id, org, { endDate: '2026-03-01' }), /YEAR_CONTAINS_TERMS/);
    await assert.rejects(calendar.updateTerm(term.id, org, { endDate: '2027-01-01' }), /TERM_OUTSIDE_ACADEMIC_YEAR/);
    assert.equal((await calendar.getTermById(term.id, org))?.endDate, '2026-06-30');
    assert.equal(await calendar.deleteTerm(term.id, org), true);
    assert.equal(await calendar.deleteAcademicYear(year.id, org), true);
  } finally {
    await closePostgresPool().catch(() => {});
    await pool.query('DELETE FROM organizations WHERE id = $1', [org]).catch(() => {});
    await pool.end();
    delete process.env.DATABASE_URL;
  }
});

test('PostgreSQL serializes concurrent current-term selections without losing tenant isolation', { skip: !connectionString, concurrency: false }, async () => {
  if (!connectionString) throw new Error('Isolated PostgreSQL test URL is required');
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = connectionString;
  const { academicPersistence: calendar } = await import('../server/platform/academicPersistence.ts');
  const { closePostgresPool } = await import('../src/db/postgres.ts');
  const pool = new pg.Pool({ connectionString });
  const suffix = randomUUID().replace(/-/g, '');
  const org = `calendar_concurrency_${suffix}`;
  const otherOrg = `calendar_other_${suffix}`;
  try {
    await pool.query('INSERT INTO organizations (id, slug, name) VALUES ($1,$2,$3),($4,$5,$6)', [
      org, `calendar-concurrent-${suffix}`, 'Calendar Concurrent',
      otherOrg, `calendar-other-${suffix}`, 'Calendar Other',
    ]);
    const year = await calendar.createAcademicYear({ organizationId: org, name: 'Year', startDate: '2026-01-01', endDate: '2026-12-31' });
    const secondYear = await calendar.createAcademicYear({ organizationId: org, name: 'Second year', startDate: '2027-01-01', endDate: '2027-12-31' });
    await Promise.all([
      calendar.updateAcademicYear(year.id, org, { isCurrent: true }),
      calendar.updateAcademicYear(secondYear.id, org, { isCurrent: true }),
    ]);
    assert.equal((await calendar.getAcademicYears(org)).filter(item => item.isCurrent).length, 1);
    const otherYear = await calendar.createAcademicYear({ organizationId: otherOrg, name: 'Other year', startDate: '2026-01-01', endDate: '2026-12-31' });
    const first = await calendar.createTerm({ organizationId: org, academicYearId: year.id, name: 'First', startDate: '2026-01-01', endDate: '2026-06-30' });
    const second = await calendar.createTerm({ organizationId: org, academicYearId: year.id, name: 'Second', startDate: '2026-07-01', endDate: '2026-12-31' });
    const outside = await calendar.createTerm({ organizationId: otherOrg, academicYearId: otherYear.id, name: 'Outside', startDate: '2026-01-01', endDate: '2026-06-30', isCurrent: true });
    await Promise.all([
      calendar.updateTerm(first.id, org, { isCurrent: true }),
      calendar.updateTerm(second.id, org, { isCurrent: true }),
    ]);
    const terms = await calendar.getTerms(org, year.id);
    assert.equal(terms.filter(term => term.isCurrent).length, 1);
    assert.equal((await calendar.getTermById(outside.id, otherOrg))?.isCurrent, true);
  } finally {
    await closePostgresPool().catch(() => {});
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::varchar[])', [[org, otherOrg]]).catch(() => {});
    await pool.end();
    delete process.env.DATABASE_URL;
  }
});
