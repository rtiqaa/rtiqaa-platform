import test from 'node:test';
import assert from 'node:assert/strict';
import type { StudentQuery } from '../server/platform/studentPersistence.ts';
import { assertEnrollmentReferences } from '../server/platform/studentPersistence.ts';

test('student persistence rejects a classroom outside the tenant', async () => {
  const client = {
    query: async () => ({ rows: [{ classroom_ok: false, year_ok: true }] }),
  } as unknown as StudentQuery;
  await assert.rejects(
    () => assertEnrollmentReferences(client, 'org_a', 'class_b', 'year_a'),
    /INVALID_CLASSROOM/,
  );
});

test('student persistence rejects an academic year outside the tenant', async () => {
  const client = {
    query: async () => ({ rows: [{ classroom_ok: true, year_ok: false }] }),
  } as unknown as StudentQuery;
  await assert.rejects(
    () => assertEnrollmentReferences(client, 'org_a', 'class_a', 'year_b'),
    /INVALID_ACADEMIC_YEAR/,
  );
});
