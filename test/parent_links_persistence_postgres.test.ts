import { randomUUID } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing parent-link persistence test outside disposable loopback PostgreSQL');
  }
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = connectionString;
}

test('Parent links persist, remain tenant-scoped, and deletion revokes access', { skip: !connectionString }, async () => {
  const {
    createParentStudentLink,
    deleteParentStudentLink,
    listParentStudentLinks,
  } = await import('../server/platform/parentLinkPersistence.ts');
  const { closePostgresPool } = await import('../src/db/postgres.ts');
  let pool = new pg.Pool({ connectionString });
  const { PostgresIdentityRepository } = await import('../server/platform/identity/postgresRepository.ts');
  const { withIdentityRepository } = await import('../server/platform/identity/index.ts');
  const usePostgres = <T>(work: () => Promise<T>) =>
    withIdentityRepository(new PostgresIdentityRepository(() => pool), work);
  const id = randomUUID().replace(/-/g, '');
  const orgA = 'parent_link_a_' + id;
  const orgB = 'parent_link_b_' + id;
  const parentA = 'parent_a_' + id;
  const studentA = 'student_a_' + id;
  const parentB = 'parent_b_' + id;
  const studentB = 'student_b_' + id;
  try {
    await pool.query(
      'INSERT INTO organizations (id, slug, name) VALUES ($1, $2, $3), ($4, $5, $6)',
      [orgA, 'parent-a-' + id, 'Parent A', orgB, 'parent-b-' + id, 'Parent B'],
    );
    await pool.query(
      `INSERT INTO users (id, organization_id, email, full_name, role)
       VALUES ($1,$2,$3,'Parent A','PARENT'),($4,$2,$5,'Student A','STUDENT'),
              ($6,$7,$8,'Parent B','PARENT'),($9,$7,$10,'Student B','STUDENT')`,
      [parentA, orgA, parentA + '@example.test', studentA, studentA + '@example.test',
        parentB, orgB, parentB + '@example.test', studentB, studentB + '@example.test'],
    );
    await pool.query(
      `INSERT INTO organization_memberships(id,user_id,organization_id,role,status)
       VALUES ($1,$2,$3,'PARENT','ACTIVE'),($4,$5,$3,'STUDENT','ACTIVE'),
              ($6,$7,$8,'PARENT','ACTIVE'),($9,$10,$8,'STUDENT','ACTIVE')`,
      ['membership_parent_' + id, parentA, orgA, 'membership_student_' + id, studentA,
        'membership_parent_b_' + id, parentB, orgB, 'membership_student_b_' + id, studentB],
    );
    const created = await usePostgres(() => createParentStudentLink({
      organizationId: orgA, parentId: parentA, studentId: studentA,
      relationship: 'FATHER', isEmergencyContact: true,
    }));
    assert.equal((await usePostgres(() => listParentStudentLinks(orgA, { parentId: parentA }))).length, 1);
    assert.deepEqual(await usePostgres(() => listParentStudentLinks(orgB, { parentId: parentA })), []);
    assert.deepEqual(await usePostgres(() => listParentStudentLinks(orgA, { parentId: parentB })), []);
    await assert.rejects(usePostgres(() => createParentStudentLink({
      organizationId: orgA, parentId: parentB, studentId: studentA,
      relationship: 'FATHER', isEmergencyContact: true,
    })));
    await pool.end();
    pool = new pg.Pool({ connectionString });
    assert.equal((await usePostgres(() => listParentStudentLinks(orgA, { studentId: studentA })))[0]?.id, created.id);
    assert.equal(await usePostgres(() => deleteParentStudentLink(created.id, orgB)), false);
    assert.equal(await usePostgres(() => deleteParentStudentLink(created.id, orgA)), true);
    assert.deepEqual(await usePostgres(() => listParentStudentLinks(orgA, { parentId: parentA })), []);
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::varchar[])', [[orgA, orgB]]);
    await pool.end();
    await closePostgresPool();
  }
});
