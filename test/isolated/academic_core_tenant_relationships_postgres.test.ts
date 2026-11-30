import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

const databaseUrl = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;

test('core academic composite foreign keys reject cross-tenant writes in PostgreSQL', { concurrency: false }, async () => {
  assert.ok(databaseUrl, 'An isolated PostgreSQL test database URL is required');
  const target = new URL(databaseUrl);
  assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(target.hostname) &&
      target.pathname.toLowerCase().includes('test'),
    `Refusing academic tenant FK test against non-test database: ${target.hostname}`,
  );

  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  const suffix = randomUUID().replace(/-/g, '');
  const id = (prefix: string) => `${prefix}_${suffix}`;
  const orgA = id('org_a'), orgB = id('org_b');
  const gradeA = id('grade_a'), gradeB = id('grade_b');
  const teacherA = id('teacher_a'), teacherB = id('teacher_b');
  const studentA = id('student_a'), studentB = id('student_b');
  const subjectA = id('subject_a'), subjectB = id('subject_b');
  const yearA = id('year_a'), yearB = id('year_b');
  const termA = id('term_a'), termB = id('term_b');
  const classroomA = id('class_a'), classroomB = id('class_b'), legacyClassroom = id('legacy_class');
  const validCourse = id('course_valid'), legacyCourse = id('course_legacy');

  try {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await pool.query(fs.readFileSync('src/db/schema.sql', 'utf8'));
    for (const file of [
      'src/db/migrations/002_universal_identity_and_sis.sql',
      'src/db/migrations/003_durable_identity.sql',
    ]) {
      await pool.query(fs.readFileSync(file, 'utf8'));
    }

    await pool.query(
      'INSERT INTO organizations (id, slug, name) VALUES ($1,$2,$3),($4,$5,$6)',
      [orgA, id('slug_a'), 'Tenant A', orgB, id('slug_b'), 'Tenant B'],
    );
    await pool.query(
      `INSERT INTO grade_levels (id, organization_id, name)
       VALUES ($1,$2,'Grade A'),($3,$4,'Grade B')`,
      [gradeA, orgA, gradeB, orgB],
    );
    await pool.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES
         ($1,$2,$3,'Teacher A','TEACHER',true),
         ($4,$5,$6,'Teacher B','TEACHER',true),
         ($7,$2,$8,'Student A','STUDENT',true),
         ($9,$5,$10,'Student B','STUDENT',true)`,
      [
        teacherA, orgA, `${teacherA}@example.test`,
        teacherB, orgB, `${teacherB}@example.test`,
        studentA, `${studentA}@example.test`,
        studentB, `${studentB}@example.test`,
      ],
    );
    await pool.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status)
       VALUES
         ($1,$2,$3,'TEACHER','ACTIVE'),
         ($4,$5,$6,'TEACHER','ACTIVE'),
         ($7,$8,$3,'STUDENT','ACTIVE'),
         ($9,$10,$6,'STUDENT','ACTIVE')`,
      [
        id('mem_ta'), teacherA, orgA,
        id('mem_tb'), teacherB, orgB,
        id('mem_sa'), studentA,
        id('mem_sb'), studentB,
      ],
    );
    await pool.query(
      `INSERT INTO subjects (id, organization_id, name, code)
       VALUES ($1,$2,'Subject A',$3),($4,$5,'Subject B',$6)`,
      [subjectA, orgA, id('sub_a'), subjectB, orgB, id('sub_b')],
    );
    await pool.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date)
       VALUES ($1,$2,'Year A','2026-01-01','2026-12-31'),
              ($3,$4,'Year B','2026-01-01','2026-12-31')`,
      [yearA, orgA, yearB, orgB],
    );
    await pool.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date)
       VALUES ($1,$2,$3,'Term A','2026-01-01','2026-06-30'),
              ($4,$5,$6,'Term B','2026-01-01','2026-06-30')`,
      [termA, orgA, yearA, termB, orgB, yearB],
    );
    await pool.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name)
       VALUES ($1,$2,$3,'Class A'),($4,$5,$6,'Class B'),($7,$2,$6,'Legacy cross-tenant class')`,
      [classroomA, orgA, gradeA, classroomB, orgB, gradeB, legacyClassroom],
    );
    await pool.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES
         ($1,$2,$3,$4,$5,$6,'Valid course A'),
         ($7,$2,$8,$4,$9,$6,'Legacy cross-tenant course')`,
      [validCourse, orgA, subjectA, termA, teacherA, classroomA, legacyCourse, subjectB, teacherB],
    );
    await pool.query(
      `INSERT INTO teacher_assignments
        (id, organization_id, teacher_id, course_id, subject_id, classroom_id, academic_year_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id('legacy_assignment'), orgA, teacherB, validCourse, subjectA, classroomA, yearB],
    );
    await pool.query(
      `INSERT INTO student_enrollments
        (id, organization_id, student_id, classroom_id, academic_year_id)
       VALUES ($1,$2,$3,$4,$5)`,
      [id('legacy_enrollment'), orgA, studentB, classroomA, yearB],
    );

    await pool.query(fs.readFileSync('src/db/migrations/014_academic_core_tenant_relationships.sql', 'utf8'));

    const checks = [
      pool.query(
        `INSERT INTO classrooms (id, organization_id, grade_level_id, name)
         VALUES ($1,$2,$3,'Rejected class')`,
        [id('bad_class'), orgA, gradeB],
      ),
      pool.query(
        `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
         VALUES ($1,$2,$3,$4,$5,$6,'Rejected subject link')`,
        [id('bad_course_subject'), orgA, subjectB, termA, teacherA, classroomA],
      ),
      pool.query(
        `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
         VALUES ($1,$2,$3,$4,$5,$6,'Rejected teacher link')`,
        [id('bad_course_teacher'), orgA, subjectA, termA, teacherB, classroomA],
      ),
      pool.query(
        `INSERT INTO teacher_assignments
          (id, organization_id, teacher_id, course_id, subject_id, classroom_id, academic_year_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id('bad_assignment'), orgA, teacherB, validCourse, subjectA, classroomA, yearA],
      ),
      pool.query(
        `INSERT INTO student_enrollments
          (id, organization_id, student_id, classroom_id, academic_year_id)
         VALUES ($1,$2,$3,$4,$5)`,
        [id('bad_enrollment'), orgA, studentB, classroomA, yearA],
      ),
    ];
    for (const check of checks) {
      await assert.rejects(check, (error: unknown) => (error as { code?: string }).code === '23503');
    }

    await pool.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name)
       VALUES ($1,$2,$3,'Valid new class')`,
      [id('valid_class'), orgA, gradeA],
    );
    await pool.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1,$2,$3,$4,$5,$6,'Valid new course')`,
      [id('valid_course_new'), orgA, subjectA, termA, teacherA, classroomA],
    );
    await pool.query(
      `INSERT INTO teacher_assignments
        (id, organization_id, teacher_id, course_id, subject_id, classroom_id, academic_year_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id('valid_assignment'), orgA, teacherA, validCourse, subjectA, classroomA, yearA],
    );
    await pool.query(
      `INSERT INTO student_enrollments
        (id, organization_id, student_id, classroom_id, academic_year_id)
       VALUES ($1,$2,$3,$4,$5)`,
      [id('valid_enrollment'), orgA, studentA, classroomA, yearA],
    );

    const legacy = await pool.query(
      `SELECT
        (SELECT count(*) FROM classrooms WHERE id = $1) AS legacy_classroom,
        (SELECT count(*) FROM courses WHERE id = $2) AS legacy_course`,
      [legacyClassroom, legacyCourse],
    );
    assert.equal(Number(legacy.rows[0].legacy_classroom), 1);
    assert.equal(Number(legacy.rows[0].legacy_course), 1);
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::varchar[])', [[orgA, orgB]]).catch(() => undefined);
    await pool.end();
  }
});
