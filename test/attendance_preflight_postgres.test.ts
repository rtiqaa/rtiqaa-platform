import { before, beforeEach, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { attendanceIntegrityPreflight } from '../src/db/attendanceIntegrityPreflight.ts';

const url = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (url) {
  const parsed = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !['127.0.0.1', 'localhost'].includes(parsed.hostname)
    || parsed.search || parsed.hash || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(parsed.pathname)) {
    throw new Error('Attendance preflight tests require a disposable loopback database');
  }
}

for (const keyType of ['varchar(64)', 'uuid']) {
  describe(`Read-only attendance preflight with ${keyType} keys`, { skip: !url }, () => {
    let pool: pg.Pool;
    const org = randomUUID(), otherOrg = randomUUID(), classroom = randomUUID(), course = randomUUID(), student = randomUUID();
    before(() => { pool = new pg.Pool({ connectionString: url }); });
    beforeEach(async () => {
      // Only synthetic pre-005 table fixtures. No migration file or runner is
      // imported or executed, including 005. All DDL stays in the new test DB.
      await pool.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;
        CREATE TABLE attendance_sessions (
          id ${keyType} PRIMARY KEY, organization_id ${keyType} NOT NULL,
          classroom_id ${keyType} NOT NULL, course_id ${keyType}, date date NOT NULL
        );
        CREATE TABLE attendance_records (
          id ${keyType} PRIMARY KEY, organization_id ${keyType} NOT NULL,
          classroom_id ${keyType} NOT NULL, course_id ${keyType}, student_id ${keyType} NOT NULL,
          session_id ${keyType} REFERENCES attendance_sessions(id) ON DELETE SET NULL, date date NOT NULL,
          CONSTRAINT uq_attendance_records_unique UNIQUE (organization_id,classroom_id,student_id,date,course_id)
        );`);
    });
    after(async () => { await pool?.end(); });
    async function session(organization = org, courseId: string | null = course) {
      const id = randomUUID();
      await pool.query('INSERT INTO attendance_sessions(id,organization_id,classroom_id,course_id,date) VALUES($1,$2,$3,$4,$5)', [id, organization, classroom, courseId, '2026-10-15']);
      return id;
    }
    async function record(sessionId: string | null = null, courseId: string | null = course, organization = org, studentId = student) {
      const id = randomUUID();
      await pool.query('INSERT INTO attendance_records(id,organization_id,classroom_id,course_id,student_id,session_id,date) VALUES($1,$2,$3,$4,$5,$6,$7)', [id, organization, classroom, courseId, studentId, sessionId, '2026-10-15']);
      return id;
    }
    async function report() {
      const before = (await pool.query('SELECT * FROM attendance_records ORDER BY id')).rows;
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const result = await attendanceIntegrityPreflight(client);
        assert.equal((await client.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on');
        await client.query('ROLLBACK');
        assert.deepEqual((await pool.query('SELECT * FROM attendance_records ORDER BY id')).rows, before);
        return result;
      } finally { await client.query('ROLLBACK'); client.release(); }
    }
    it('accepts empty pre-005 schema without requiring a migration', async () => {
      const result = await report();
      assert.equal(result.ok, true);
      assert.equal(result.total_records, 0);
      assert.equal(result.schema.session_unique, null);
      assert.equal(result.schema.old_unique, 'UNIQUE (organization_id, classroom_id, student_id, date, course_id)');
    });
    it('counts uniquely backfillable, linked and unmatched records without modifying them', async () => {
      const id = await session();
      await record(); await record(id, course, org, randomUUID()); await record(null, randomUUID(), org, randomUUID());
      const result = await report();
      assert.equal(result.ok, true);
      assert.equal(result.total_records, 3);
      assert.equal(result.unlinked_records, 2);
      assert.equal(result.unique_backfill_records, 1);
      assert.equal(result.unmatched_legacy_records, 1);
      assert.equal(result.duplicate_session_students, 0);
    });
    it('keeps ambiguous candidates rejected and excludes them from duplicate inference', async () => {
      await session(); await session(); await record();
      const result = await report();
      assert.equal(result.ok, false);
      assert.equal(result.ambiguous_records, 1);
      assert.equal(result.unique_backfill_records, 0);
      assert.equal(result.duplicate_session_students, 0);
    });
    it('detects duplicates between a linked record and its sole legacy candidate', async () => {
      const id = await session(org, null);
      await record(id, null); await record(null, null);
      const result = await report();
      assert.equal(result.ok, false);
      assert.equal(result.unique_backfill_records, 1);
      assert.equal(result.duplicate_session_students, 1);
    });
    it('does not infer a candidate from another tenant even with matching class/course/date', async () => {
      await session(otherOrg); await record();
      const result = await report();
      assert.equal(result.ok, true);
      assert.equal(result.unique_backfill_records, 0);
      assert.equal(result.unmatched_legacy_records, 1);
      assert.equal(result.duplicate_session_students, 0);
    });
    it('rejects a linked foreign-tenant session without weakening reference checks', async () => {
      const id = await session(otherOrg); await record(id);
      const result = await report();
      assert.equal(result.ok, false);
      assert.equal(result.invalid_session_references, 1);
    });
  });
}
