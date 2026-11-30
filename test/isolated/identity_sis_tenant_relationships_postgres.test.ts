import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

const databaseUrl = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;

test('identity and SIS profile composite foreign keys reject cross-tenant writes', { concurrency: false }, async () => {
  assert.ok(databaseUrl, 'An isolated PostgreSQL test database URL is required');
  const target = new URL(databaseUrl);
  assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(target.hostname) &&
      target.pathname.toLowerCase().includes('test'),
    `Refusing identity/SIS tenant migration test against non-test database: ${target.hostname}`,
  );

  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  const suffix = randomUUID().replace(/-/g, '');
  const id = (prefix: string) => `${prefix}_${suffix}`;
  const orgA = id('org_a'), orgB = id('org_b');
  const parentA = id('parent_a'), studentA = id('student_a');
  const parentB = id('parent_b'), studentB = id('student_b'), extraA = id('extra_a');
  const platformRoleUser = id('platform_role_user'), newPlatformUser = id('new_platform_user');
  const gradeA = id('grade_a'), gradeB = id('grade_b');
  const classroomA = id('class_a'), classroomB = id('class_b');
  const profileA = id('profile_a'), profileB = id('profile_b');
  const legacyLink = id('legacy_link'), legacyToken = id('legacy_token');

  try {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const file of [
      'src/db/schema.sql',
      'src/db/migrations/002_universal_identity_and_sis.sql',
      'src/db/migrations/003_durable_identity.sql',
      'src/db/migrations/013_tenant_relationship_integrity.sql',
      'src/db/migrations/014_academic_core_tenant_relationships.sql',
    ]) {
      await pool.query(fs.readFileSync(file, 'utf8'));
    }

    await pool.query(
      'INSERT INTO organizations (id, slug, name) VALUES ($1,$2,$3),($4,$5,$6)',
      [orgA, id('slug_a'), 'Tenant A', orgB, id('slug_b'), 'Tenant B'],
    );
    await pool.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES
         ($1,$2,$3,'Parent A','PARENT',true),
         ($4,$2,$5,'Student A','STUDENT',true),
         ($6,$7,$8,'Parent B','PARENT',true),
         ($9,$7,$10,'Student B','STUDENT',true),
         ($11,$2,$12,'Extra A','STUDENT',true),
         ($13,$2,$14,'Legacy platform role','SUPER_ADMIN',true),
         ($15,$2,$16,'New platform role','SUPER_ADMIN',true)`,
      [
        parentA, orgA, `${parentA}@example.test`,
        studentA, `${studentA}@example.test`,
        parentB, orgB, `${parentB}@example.test`,
        studentB, `${studentB}@example.test`,
        extraA, `${extraA}@example.test`,
        platformRoleUser, `${platformRoleUser}@example.test`,
        newPlatformUser, `${newPlatformUser}@example.test`,
      ],
    );
    await pool.query(
      `INSERT INTO organization_memberships (id,user_id,organization_id,role,status)
       VALUES
         ($1,$2,$3,'PARENT','ACTIVE'),
         ($4,$5,$3,'STUDENT','ACTIVE'),
         ($6,$7,$8,'PARENT','ACTIVE'),
         ($9,$10,$8,'STUDENT','ACTIVE'),
         ($11,$12,$3,'STUDENT','ACTIVE'),
         ($13,$14,$3,'SUPER_ADMIN','ACTIVE')`,
      [
        id('mem_pa'), parentA, orgA, id('mem_sa'), studentA,
        id('mem_pb'), parentB, orgB, id('mem_sb'), studentB, id('mem_ea'), extraA,
        id('mem_legacy_admin'), platformRoleUser,
      ],
    );
    await pool.query(
      `INSERT INTO grade_levels (id,organization_id,name)
       VALUES ($1,$2,'Grade A'),($3,$4,'Grade B')`,
      [gradeA, orgA, gradeB, orgB],
    );
    await pool.query(
      `INSERT INTO classrooms (id,organization_id,grade_level_id,name)
       VALUES ($1,$2,$3,'Class A'),($4,$5,$6,'Class B')`,
      [classroomA, orgA, gradeA, classroomB, orgB, gradeB],
    );
    await pool.query(
      `INSERT INTO student_profiles
        (id,organization_id,first_name,last_name,full_name,grade_level_id,classroom_id,claimed_by_user_id)
       VALUES
        ($1,$2,'Student','A','Student A',$3,$4,$5),
        ($6,$7,'Student','B','Student B',$8,$9,$10)`,
      [profileA, orgA, gradeA, classroomA, studentA, profileB, orgB, gradeB, classroomB, studentB],
    );

    // Preserve legacy cross-tenant relationships for explicit remediation.
    await pool.query(
      'INSERT INTO parent_student_links (id,organization_id,parent_id,student_id) VALUES ($1,$2,$3,$4)',
      [legacyLink, orgA, parentB, studentB],
    );
    await pool.query(
      `INSERT INTO parent_link_tokens
        (id,organization_id,student_profile_id,token_hash,expires_at,used_by_user_id,created_by)
       VALUES ($1,$2,$3,$4,now()+interval '1 day',$5,$6)`,
      [legacyToken, orgA, profileB, id('hash'), studentB, parentB],
    );

    await pool.query(fs.readFileSync('src/db/migrations/015_identity_sis_tenant_relationships.sql', 'utf8'));

    const expectedConstraints = [
      'fk_users_classroom_tenant',
      'fk_memberships_classroom_tenant',
      'fk_parent_student_links_parent_membership',
      'fk_parent_student_links_student_membership',
      'fk_student_records_student_membership',
      'fk_student_profiles_grade_tenant',
      'fk_student_profiles_classroom_tenant',
      'fk_student_profiles_claimed_user_membership',
      'fk_parent_link_tokens_profile_tenant',
      'fk_parent_link_tokens_used_user_membership',
      'fk_parent_link_tokens_created_by_membership',
      'ck_memberships_no_platform_super_admin',
    ];
    const constraints = await pool.query(
      `SELECT conname,convalidated FROM pg_constraint
       WHERE conname = ANY($1::text[])`,
      [expectedConstraints],
    );
    assert.equal(constraints.rowCount, expectedConstraints.length);
    assert.ok(constraints.rows.every(row => row.convalidated === false), 'Legacy rows must remain unvalidated for explicit remediation');

    const legacyPlatformRole = await pool.query(
      'SELECT role FROM organization_memberships WHERE user_id=$1 AND organization_id=$2',
      [platformRoleUser, orgA],
    );
    assert.equal(legacyPlatformRole.rows[0]?.role, 'SUPER_ADMIN', 'NOT VALID must preserve legacy platform-role memberships for explicit remediation');
    await assert.rejects(
      pool.query(
        'INSERT INTO organization_memberships (id,user_id,organization_id,role,status) VALUES ($1,$2,$3,$4,$5)',
        [id('bad_platform_role'), newPlatformUser, orgA, 'SUPER_ADMIN', 'ACTIVE'],
      ),
      (error: unknown) => (error as { code?: string }).code === '23514',
    );
    await assert.rejects(
      pool.query(
        'INSERT INTO parent_student_links (id,organization_id,parent_id,student_id) VALUES ($1,$2,$3,$4)',
        [id('bad_link'), orgA, parentB, studentA],
      ),
      (error: unknown) => (error as { code?: string }).code === '23503',
    );
    await assert.rejects(
      pool.query(
        'INSERT INTO organization_memberships (id,user_id,organization_id,role,status,classroom_id) VALUES ($1,$2,$3,$4,$5,$6)',
        [id('bad_membership'), newPlatformUser, orgA, 'STUDENT', 'ACTIVE', classroomB],
      ),
      (error: unknown) => (error as { code?: string }).code === '23503',
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO student_profiles (id,organization_id,first_name,last_name,full_name,grade_level_id)
         VALUES ($1,$2,'Bad','Profile','Bad Profile',$3)`,
        [id('bad_profile'), orgA, gradeB],
      ),
      (error: unknown) => (error as { code?: string }).code === '23503',
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO parent_link_tokens (id,organization_id,student_profile_id,token_hash,expires_at,created_by)
         VALUES ($1,$2,$3,$4,now()+interval '1 day',$5)`,
        [id('bad_token'), orgA, profileB, id('bad_hash'), parentA],
      ),
      (error: unknown) => (error as { code?: string }).code === '23503',
    );

    await pool.query(
      'INSERT INTO parent_student_links (id,organization_id,parent_id,student_id) VALUES ($1,$2,$3,$4)',
      [id('valid_link'), orgA, parentA, studentA],
    );
    const legacy = await pool.query(
      'SELECT (SELECT count(*) FROM parent_student_links WHERE id=$1) AS link_count, (SELECT count(*) FROM parent_link_tokens WHERE id=$2) AS token_count',
      [legacyLink, legacyToken],
    );
    assert.equal(Number(legacy.rows[0].link_count), 1);
    assert.equal(Number(legacy.rows[0].token_count), 1);
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::varchar[])', [[orgA, orgB]]).catch(() => undefined);
    await pool.end();
  }
});
