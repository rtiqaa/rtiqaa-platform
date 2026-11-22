import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import express from 'express';
import pg from 'pg';
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { platformApiRouter } from '../server/platform/index.ts';
import { resetStorageServiceForTesting } from '../server/platform/storage/service.ts';
import { MockStorageProvider } from '../server/platform/storage/mockProvider.ts';
import type { UserRole } from '../server/platform/types.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const envKeys = [
  'NODE_ENV',
  'DATABASE_URL',
  'PGHOST',
  'PGDATABASE',
  'PGUSER',
  'PGPASSWORD',
  'PGPORT',
  'AUTH_SECRET',
  'ONLINE_ASSESSMENTS_SCHEMA_READY',
  'ONLINE_ASSESSMENTS_ENABLED',
] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Digital Educational Library End-to-End Completion Suite (PostgreSQL + Storage + RBAC + Enrollment Scope)', () => {
  let pglite: PGlite;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;
  let storageProvider: MockStorageProvider;

  let orgAId: string;
  let orgBId: string;
  let yearAId: string;
  let yearBId: string;
  let termAId: string;
  let termBId: string;
  let gradeA1Id: string;
  let gradeA2Id: string;
  let gradeB1Id: string;
  let classroomA1Id: string;
  let classroomA2Id: string;
  let classroomB1Id: string;
  let subjectMathAId: string;
  let subjectPhysAId: string;
  let subjectMathBId: string;
  let courseA1Id: string;
  let courseA2Id: string;
  let courseB1Id: string;

  let adminAId: string;
  let teacherA1Id: string;
  let teacherA2Id: string;
  let studentS1Id: string; // ACTIVE enrollment in classroomA1Id, membership.classroom_id = NULL
  let studentS2StaleClassId: string; // ACTIVE enrollment in classroomA2Id, stale membership.classroom_id = classroomA1Id
  let studentS3NoEnrollmentId: string; // membership.classroom_id = classroomA1Id, NO student_enrollments row
  let studentS4TransferredId: string; // membership.classroom_id = classroomA1Id, student_enrollments.status = 'TRANSFERRED'
  let studentS5SuspendedId: string; // ACTIVE student_enrollments in classroomA1Id, but student_records.status = 'SUSPENDED'
  let parentP1Id: string; // linked to studentS1Id
  let parentP2UnlinkedId: string; // no linked student
  let teacherB1Id: string;
  let studentB1Id: string;

  let adminAToken: string;
  let teacherA1Token: string;
  let teacherA2Token: string;
  let studentS1Token: string;
  let studentS2StaleClassToken: string;
  let studentS3NoEnrollmentToken: string;
  let studentS4TransferredToken: string;
  let studentS5SuspendedToken: string;
  let parentP1Token: string;
  let parentP2UnlinkedToken: string;
  let teacherB1Token: string;
  let studentB1Token: string;

  function makeToken(userId: string, orgId: string, role: UserRole, memId: string): string {
    return generateToken(
      {
        id: userId,
        email: `${userId}@example.test`,
        fullName: userId,
        role,
        isActive: true,
        createdAt: '',
        updatedAt: '',
      },
      orgId,
      role,
      memId,
      'ORGANIZATION',
    );
  }

  async function api(
    method: string,
    path: string,
    token: string,
    body?: unknown,
  ): Promise<{ status: number; body: any }> {
    const res = await fetch(`${baseUrl}/api/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, body: json };
  }

  async function uploadLibraryFile(
    token: string,
    resourceId: string,
    filename = 'algebra-notes.pdf',
    sizeBytes = 4096,
    customMetadata: Record<string, unknown> = { purpose: 'library_resource' },
  ): Promise<string> {
    const uploadRes = await api('POST', '/storage/upload-url', token, {
      resourceType: 'curriculum_document',
      resourceId,
      filename,
      contentType: 'application/pdf',
      sizeBytes,
      customMetadata,
    });
    assert.equal(uploadRes.status, 200, `Upload URL failed: ${JSON.stringify(uploadRes.body)}`);
    const { storageObjectId, objectKey } = uploadRes.body.data;
    storageProvider.simulateUpload(objectKey, sizeBytes, 'application/pdf');
    const finalRes = await api('POST', `/storage/finalize/${storageObjectId}`, token);
    assert.equal(finalRes.status, 200, `Finalize failed: ${JSON.stringify(finalRes.body)}`);
    return storageObjectId as string;
  }

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_library_e2e';
    process.env.ONLINE_ASSESSMENTS_SCHEMA_READY = 'true';
    process.env.ONLINE_ASSESSMENTS_ENABLED = 'true';

    storageProvider = new MockStorageProvider('https://mock-s3.local');
    resetStorageServiceForTesting({ provider: 'memory', bucket: 'rtiqa-test-bucket' }, storageProvider);

    pglite = new PGlite({ extensions: { vector, uuid_ossp } });
    const stripExt = (sql: string) => sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '');
    await pglite.exec(stripExt(fs.readFileSync('src/db/schema.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/002_universal_identity_and_sis.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/003_durable_identity.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/004_attendance_session_notes.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/007_online_assessments.sql', 'utf8')));

    for (const version of [
      '001_initial_schema',
      '002_universal_identity_and_sis',
      '003_durable_identity',
      '004_attendance_session_notes',
      '007_online_assessments',
    ]) {
      await pglite.query('INSERT INTO _schema_migrations(version) VALUES ($1)', [version]);
    }

    const runQuery = async (text: string, params?: unknown[]) => {
      const normalized = text.trim().toUpperCase();
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
        await pglite.exec(normalized);
        return { rows: [], rowCount: 0 };
      }
      const res = await pglite.query(text, params);
      return { rows: res.rows, rowCount: res.rows.length || (res as any).affectedRows || 0 };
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

    db.resetData();
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_digital_library_e2e';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const sfx = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    orgAId = `org_a_${sfx}`;
    orgBId = `org_b_${sfx}`;
    yearAId = `year_a_${sfx}`;
    yearBId = `year_b_${sfx}`;
    termAId = `term_a_${sfx}`;
    termBId = `term_b_${sfx}`;
    gradeA1Id = `grade_a1_${sfx}`;
    gradeA2Id = `grade_a2_${sfx}`;
    gradeB1Id = `grade_b1_${sfx}`;
    classroomA1Id = `class_a1_${sfx}`;
    classroomA2Id = `class_a2_${sfx}`;
    classroomB1Id = `class_b1_${sfx}`;
    subjectMathAId = `subj_math_a_${sfx}`;
    subjectPhysAId = `subj_phys_a_${sfx}`;
    subjectMathBId = `subj_math_b_${sfx}`;
    courseA1Id = `course_a1_${sfx}`;
    courseA2Id = `course_a2_${sfx}`;
    courseB1Id = `course_b1_${sfx}`;

    adminAId = `usr_admin_a_${sfx}`;
    teacherA1Id = `usr_teacher_a1_${sfx}`;
    teacherA2Id = `usr_teacher_a2_${sfx}`;
    studentS1Id = `usr_stu_s1_${sfx}`;
    studentS2StaleClassId = `usr_stu_s2_${sfx}`;
    studentS3NoEnrollmentId = `usr_stu_s3_${sfx}`;
    studentS4TransferredId = `usr_stu_s4_${sfx}`;
    studentS5SuspendedId = `usr_stu_s5_${sfx}`;
    parentP1Id = `usr_parent_p1_${sfx}`;
    parentP2UnlinkedId = `usr_parent_p2_${sfx}`;
    teacherB1Id = `usr_teacher_b1_${sfx}`;
    studentB1Id = `usr_stu_b1_${sfx}`;

    await pglite.query(
      `INSERT INTO organizations (id, slug, name, is_active)
       VALUES ($1, $2, 'مدارس الارتقاء أ', TRUE),
              ($3, $4, 'مدارس الارتقاء ب', TRUE)`,
      [orgAId, `org-a-${sfx}`, orgBId, `org-b-${sfx}`],
    );

    await pglite.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, '2026-2027', '2026-09-01', '2027-06-30', TRUE),
              ($3, $4, '2026-2027 B', '2026-09-01', '2027-06-30', TRUE)`,
      [yearAId, orgAId, yearBId, orgBId],
    );

    await pglite.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, $3, 'الفصل الأول', '2026-09-01', '2027-01-31', TRUE),
              ($4, $5, $6, 'الفصل الأول ب', '2026-09-01', '2027-01-31', TRUE)`,
      [termAId, orgAId, yearAId, termBId, orgBId, yearBId],
    );

    await pglite.query(
      `INSERT INTO grade_levels (id, organization_id, name, sequence_order)
       VALUES ($1, $2, 'الصف العاشر', 10),
              ($3, $2, 'الصف الحادي عشر', 11),
              ($4, $5, 'الصف العاشر ب', 10)`,
      [gradeA1Id, orgAId, gradeA2Id, gradeB1Id, orgBId],
    );

    await pglite.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
       VALUES ($1, $2, $3, '10-A1', 30),
              ($4, $2, $5, '11-A2', 30),
              ($6, $7, $8, '10-B1', 30)`,
      [classroomA1Id, orgAId, gradeA1Id, classroomA2Id, gradeA2Id, classroomB1Id, orgBId, gradeB1Id],
    );

    await pglite.query(
      `INSERT INTO subjects (id, organization_id, name, code)
       VALUES ($1, $2, 'الرياضيات', $3),
              ($4, $2, 'الفيزياء', $5),
              ($6, $7, 'الرياضيات ب', $8)`,
      [subjectMathAId, orgAId, `MATH-A-${sfx}`, subjectPhysAId, `PHYS-A-${sfx}`, subjectMathBId, orgBId, `MATH-B-${sfx}`],
    );

    // Universal Identity users (users.organization_id = NULL, users.classroom_id = NULL)
    const usersToCreate: Array<[string, string, UserRole]> = [
      [adminAId, 'مدير المدرسة أ', 'ORG_ADMIN'],
      [teacherA1Id, 'معلم الرياضيات أ1', 'TEACHER'],
      [teacherA2Id, 'معلم الفيزياء أ2', 'TEACHER'],
      [studentS1Id, 'طالب س1 المؤهل', 'STUDENT'],
      [studentS2StaleClassId, 'طالب س2 بشعبة عضوية قديمة', 'STUDENT'],
      [studentS3NoEnrollmentId, 'طالب س3 بدون قيد أكاديمي', 'STUDENT'],
      [studentS4TransferredId, 'طالب س4 منقول', 'STUDENT'],
      [studentS5SuspendedId, 'طالب س5 موقوف', 'STUDENT'],
      [parentP1Id, 'ولي أمر الطالب س1', 'PARENT'],
      [parentP2UnlinkedId, 'ولي أمر غير مرتبط', 'PARENT'],
      [teacherB1Id, 'معلم المدرسة ب', 'TEACHER'],
      [studentB1Id, 'طالب المدرسة ب', 'STUDENT'],
    ];

    for (const [id, name, role] of usersToCreate) {
      await pglite.query(
        `INSERT INTO users (id, organization_id, email, full_name, role, is_active, classroom_id)
         VALUES ($1, NULL, $2, $3, $4, TRUE, NULL)`,
        [id, `${id}@example.test`, name, role],
      );
    }

    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id)
       VALUES ($1, $2, $3, 'ORG_ADMIN', 'ACTIVE', NULL),
              ($4, $5, $3, 'TEACHER', 'ACTIVE', NULL),
              ($6, $7, $3, 'TEACHER', 'ACTIVE', NULL),
              ($8, $9, $3, 'STUDENT', 'ACTIVE', NULL),
              ($10, $11, $3, 'STUDENT', 'ACTIVE', $12),
              ($13, $14, $3, 'STUDENT', 'ACTIVE', $12),
              ($15, $16, $3, 'STUDENT', 'ACTIVE', $12),
              ($17, $18, $3, 'STUDENT', 'ACTIVE', $12),
              ($19, $20, $3, 'PARENT', 'ACTIVE', NULL),
              ($21, $22, $3, 'PARENT', 'ACTIVE', NULL),
              ($23, $24, $25, 'TEACHER', 'ACTIVE', NULL),
              ($26, $27, $25, 'STUDENT', 'ACTIVE', NULL)`,
      [
        `mem_adm_a_${sfx}`, adminAId, orgAId,
        `mem_ta1_${sfx}`, teacherA1Id,
        `mem_ta2_${sfx}`, teacherA2Id,
        `mem_s1_${sfx}`, studentS1Id,
        `mem_s2_${sfx}`, studentS2StaleClassId, classroomA1Id,
        `mem_s3_${sfx}`, studentS3NoEnrollmentId,
        `mem_s4_${sfx}`, studentS4TransferredId,
        `mem_s5_${sfx}`, studentS5SuspendedId,
        `mem_p1_${sfx}`, parentP1Id,
        `mem_p2_${sfx}`, parentP2UnlinkedId,
        `mem_tb1_${sfx}`, teacherB1Id, orgBId,
        `mem_sb1_${sfx}`, studentB1Id,
      ],
    );

    // Student Records
    for (const [stuId, natId, orgIdVal, statusVal] of [
      [studentS1Id, `101_${sfx}`, orgAId, 'ACTIVE'],
      [studentS2StaleClassId, `102_${sfx}`, orgAId, 'ACTIVE'],
      [studentS3NoEnrollmentId, `103_${sfx}`, orgAId, 'ACTIVE'],
      [studentS4TransferredId, `104_${sfx}`, orgAId, 'ACTIVE'],
      [studentS5SuspendedId, `105_${sfx}`, orgAId, 'SUSPENDED'],
      [studentB1Id, `201_${sfx}`, orgBId, 'ACTIVE'],
    ] as const) {
      await pglite.query(
        `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
         VALUES ($1, $2, $3, $4, '2010-05-01', 'MALE', '2026-09-01', 'ولي أمر', '+966500000000', 'FATHER', $5)`,
        [`srec_${stuId}`, orgIdVal, stuId, natId, statusVal],
      );
    }

    // Student Enrollments (Academic Source of Truth):
    // - studentS1Id: ACTIVE in classroomA1Id (while membership.classroom_id is NULL)
    // - studentS2StaleClassId: ACTIVE in classroomA2Id (while membership.classroom_id is stale classroomA1Id!)
    // - studentS3NoEnrollmentId: NO enrollment row at all
    // - studentS4TransferredId: TRANSFERRED in classroomA1Id
    // - studentS5SuspendedId: ACTIVE enrollment in classroomA1Id, but student_records.status = 'SUSPENDED'
    // - studentB1Id: ACTIVE in classroomB1Id (Org B)
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, roll_number, status)
       VALUES ($1, $2, $3, $4, $5, 'R-S1', 'ACTIVE'),
              ($6, $2, $7, $8, $5, 'R-S2', 'ACTIVE'),
              ($9, $2, $10, $4, $5, 'R-S4', 'TRANSFERRED'),
              ($11, $2, $12, $4, $5, 'R-S5', 'ACTIVE'),
              ($13, $14, $15, $16, $17, 'R-SB1', 'ACTIVE')`,
      [
        `enr_s1_${sfx}`, orgAId, studentS1Id, classroomA1Id, yearAId,
        `enr_s2_${sfx}`, studentS2StaleClassId, classroomA2Id,
        `enr_s4_${sfx}`, studentS4TransferredId,
        `enr_s5_${sfx}`, studentS5SuspendedId,
        `enr_sb1_${sfx}`, orgBId, studentB1Id, classroomB1Id, yearBId,
      ],
    );

    // Parent Link: parentP1Id -> studentS1Id
    await pglite.query(
      `INSERT INTO parent_student_links (id, organization_id, parent_id, student_id, relationship, is_emergency_contact)
       VALUES ($1, $2, $3, $4, 'FATHER', TRUE)`,
      [`plink_p1_${sfx}`, orgAId, parentP1Id, studentS1Id],
    );

    // Courses
    await pglite.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1, $2, $3, $4, $5, $6, 'الرياضيات للصف العاشر أ1'),
              ($7, $2, $8, $4, $9, $10, 'الفيزياء للصف الحادي عشر أ2'),
              ($11, $12, $13, $14, $15, $16, 'الرياضيات للمدرسة ب')`,
      [
        courseA1Id, orgAId, subjectMathAId, termAId, teacherA1Id, classroomA1Id,
        courseA2Id, subjectPhysAId, teacherA2Id, classroomA2Id,
        courseB1Id, orgBId, subjectMathBId, termBId, teacherB1Id, classroomB1Id,
      ],
    );

    adminAToken = makeToken(adminAId, orgAId, 'ORG_ADMIN', `mem_adm_a_${sfx}`);
    teacherA1Token = makeToken(teacherA1Id, orgAId, 'TEACHER', `mem_ta1_${sfx}`);
    teacherA2Token = makeToken(teacherA2Id, orgAId, 'TEACHER', `mem_ta2_${sfx}`);
    studentS1Token = makeToken(studentS1Id, orgAId, 'STUDENT', `mem_s1_${sfx}`);
    studentS2StaleClassToken = makeToken(studentS2StaleClassId, orgAId, 'STUDENT', `mem_s2_${sfx}`);
    studentS3NoEnrollmentToken = makeToken(studentS3NoEnrollmentId, orgAId, 'STUDENT', `mem_s3_${sfx}`);
    studentS4TransferredToken = makeToken(studentS4TransferredId, orgAId, 'STUDENT', `mem_s4_${sfx}`);
    studentS5SuspendedToken = makeToken(studentS5SuspendedId, orgAId, 'STUDENT', `mem_s5_${sfx}`);
    parentP1Token = makeToken(parentP1Id, orgAId, 'PARENT', `mem_p1_${sfx}`);
    parentP2UnlinkedToken = makeToken(parentP2UnlinkedId, orgAId, 'PARENT', `mem_p2_${sfx}`);
    teacherB1Token = makeToken(teacherB1Id, orgBId, 'TEACHER', `mem_tb1_${sfx}`);
    studentB1Token = makeToken(studentB1Id, orgBId, 'STUDENT', `mem_sb1_${sfx}`);

    const app = express();
    app.use(express.json());
    app.use('/api/v1', platformApiRouter);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool();
    pg.Pool.prototype.query = originalPoolQuery;
    pg.Pool.prototype.connect = originalPoolConnect;
    pg.Pool.prototype.end = originalPoolEnd;
    await pglite?.close();
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('1. Teacher/Admin Resource & Unit Lifecycle with Durable PostgreSQL Persistence & Storage Integrity', async () => {
    // 1. Teacher A1 creates a curriculum unit on courseA1Id
    const createUnitRes = await api('POST', '/library/units', teacherA1Token, {
      courseId: courseA1Id,
      title: 'الوحدة الأولى: المعادلات والمتباينات',
      description: 'أساسيات الجبر وحل المعادلات',
      isPublished: true,
    });
    assert.equal(createUnitRes.status, 201, JSON.stringify(createUnitRes.body));
    const unitId = createUnitRes.body.unit.id as string;
    assert.equal(createUnitRes.body.unit.courseId, courseA1Id);

    // Verify unit is persisted in PostgreSQL curriculum_units and NOT in in-memory db
    assert.equal(db.getUnitById(unitId, orgAId), undefined);
    const pgUnit = await pglite.query('SELECT id, title FROM curriculum_units WHERE id = $1 AND organization_id = $2', [unitId, orgAId]);
    assert.equal(pgUnit.rows.length, 1);

    const otherUnitRes = await api('POST', '/library/units', teacherA1Token, {
      courseId: courseA1Id,
      title: 'الوحدة الثانية للاختبار',
      isPublished: true,
    });
    assert.equal(otherUnitRes.status, 201);
    const otherUnitId = otherUnitRes.body.unit.id as string;
    const mismatchLessonId = `lesson_mismatch_${courseA1Id}`;
    await pglite.query(
      `INSERT INTO lessons (id, organization_id, course_id, unit_id, title, content_html)
       VALUES ($1, $2, $3, $4, 'درس مرتبط بالوحدة الثانية', '')`,
      [mismatchLessonId, orgAId, courseA1Id, otherUnitId],
    );
    const mismatchedResource = await api('POST', '/library/resources', teacherA1Token, {
      title: 'مورد باقتران درس ووحدة غير متطابق',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      courseId: courseA1Id,
      unitId,
      lessonId: mismatchLessonId,
    });
    assert.equal(mismatchedResource.status, 400);

    // Teacher A1 updates the curriculum unit
    const updateUnitRes = await api('PUT', `/library/units/${unitId}`, teacherA1Token, {
      title: 'الوحدة الأولى: المعادلات الخطية والتربيعية',
      orderIndex: 1,
    });
    assert.equal(updateUnitRes.status, 200);
    assert.equal(updateUnitRes.body.unit.title, 'الوحدة الأولى: المعادلات الخطية والتربيعية');

    // 2. Teacher A1 uploads a real file (curriculum_document) and creates a DRAFT resource linked to unitId
    const file1Id = await uploadLibraryFile(teacherA1Token, `lib_upload_1`, 'equations-guide.pdf', 8192, {
      purpose: 'library_resource',
      courseId: courseA1Id,
    });

    const createRes = await api('POST', '/library/resources', teacherA1Token, {
      title: 'مذكرة المعادلات الخطية والتربيعية',
      description: 'شرح مفصل مع أمثلة محلولة',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      unitId, // courseId, subjectId, gradeLevelId should auto-resolve from unitId -> courseA1Id!
      storageObjectId: file1Id,
      visibility: 'COURSE_STUDENTS',
      status: 'DRAFT',
      tags: ['جبر', 'معادلات'],
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    const resourceId = createRes.body.resource.id as string;
    assert.equal(createRes.body.resource.courseId, courseA1Id, 'courseId must auto-resolve from unitId');
    assert.equal(createRes.body.resource.subjectId, subjectMathAId, 'subjectId must auto-resolve from course');
    assert.equal(createRes.body.resource.gradeLevelId, gradeA1Id, 'gradeLevelId must auto-resolve from course classroom');
    assert.equal(createRes.body.resource.status, 'DRAFT');
    assert.equal(createRes.body.resource.storageObjectId, file1Id);
    assert.equal(createRes.body.resource.fileSize, 8192);

    // Verify durable PostgreSQL persistence (not in-memory Map)
    assert.equal(db.getLibraryResourceById(resourceId, orgAId), undefined);
    const pgRes = await pglite.query('SELECT id, course_id, subject_id, grade_level_id, status FROM library_resources WHERE id = $1 AND organization_id = $2', [resourceId, orgAId]);
    assert.equal(pgRes.rows.length, 1);

    // 3. While in DRAFT, Student S1 cannot see or access the resource
    const s1DraftList = await api('GET', '/library/resources', studentS1Token);
    assert.equal(s1DraftList.status, 200);
    assert.ok(!s1DraftList.body.resources.some((r: any) => r.id === resourceId));
    assert.equal((await api('GET', `/library/resources/${resourceId}`, studentS1Token)).status, 403);
    assert.equal((await api('GET', `/storage/download-url/${file1Id}`, studentS1Token)).status, 403);

    // 4. Teacher A1 publishes the resource and updates metadata
    const publishRes = await api('PUT', `/library/resources/${resourceId}`, teacherA1Token, {
      title: 'مذكرة المعادلات الخطية والتربيعية (نسخة معتمدة)',
      status: 'PUBLISHED',
    });
    assert.equal(publishRes.status, 200);
    assert.equal(publishRes.body.resource.status, 'PUBLISHED');
    assert.equal(publishRes.body.resource.title, 'مذكرة المعادلات الخطية والتربيعية (نسخة معتمدة)');

    // 5. Attempting to delete the linked storage object directly is blocked with 409 STORAGE_OBJECT_IN_USE
    const directDelFile = await api('DELETE', `/storage/${file1Id}`, teacherA1Token);
    assert.equal(directDelFile.status, 409);
    assert.equal(directDelFile.body.error, 'STORAGE_OBJECT_IN_USE');

    // 6. Teacher A1 replaces the attached file with a new uploaded file -> old file is cleaned up
    const file2Id = await uploadLibraryFile(teacherA1Token, resourceId, 'equations-guide-v2.pdf', 12288, {
      purpose: 'library_resource',
      courseId: courseA1Id,
    });
    const replaceFileRes = await api('PUT', `/library/resources/${resourceId}`, teacherA1Token, {
      storageObjectId: file2Id,
    });
    assert.equal(replaceFileRes.status, 200);
    assert.equal(replaceFileRes.body.resource.storageObjectId, file2Id);
    assert.equal(replaceFileRes.body.resource.fileSize, 12288);

    const oldFileRow = await pglite.query<{ status: string }>('SELECT status FROM storage_objects WHERE id = $1 AND organization_id = $2', [file1Id, orgAId]);
    assert.equal(oldFileRow.rows[0]?.status, 'DELETED', 'Replaced storage object must be marked DELETED');

    // 7. Teacher A1 creates an External URL resource (school-wide PUBLIC_SCHOOL) and a temporary resource to test delete + file cleanup
    const extRes = await api('POST', '/library/resources', teacherA1Token, {
      title: 'فيديو شرح قوانين الأسس واللوغاريتمات',
      description: 'درس مرئي تفاعلي عام',
      resourceType: 'VIDEO',
      format: 'youtube',
      externalUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      visibility: 'PUBLIC_SCHOOL',
      status: 'PUBLISHED',
      tags: ['فيديو', 'أسس'],
    });
    assert.equal(extRes.status, 201);

    const tempFileId = await uploadLibraryFile(teacherA1Token, 'temp_res_upload', 'temp.pdf', 1024);
    const tempRes = await api('POST', '/library/resources', teacherA1Token, {
      title: 'مورد مؤقت للحذف',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      courseId: courseA1Id,
      storageObjectId: tempFileId,
      visibility: 'PRIVATE',
      status: 'DRAFT',
    });
    assert.equal(tempRes.status, 201);
    const tempResId = tempRes.body.resource.id as string;

    const delTemp = await api('DELETE', `/library/resources/${tempResId}`, teacherA1Token);
    assert.equal(delTemp.status, 200);
    assert.equal((await api('GET', `/library/resources/${tempResId}`, teacherA1Token)).status, 404);
    const tempFileRow = await pglite.query<{ status: string }>('SELECT status FROM storage_objects WHERE id = $1 AND organization_id = $2', [tempFileId, orgAId]);
    assert.equal(tempFileRow.rows[0]?.status, 'DELETED', 'Deleting resource must also delete its storage object');
  });

  it('2. Teacher Course Scope, RBAC & Cross-Tenant Isolation', async () => {
    const unitList = await api('GET', `/library/units/course/${courseA1Id}`, teacherA1Token);
    const unitA1Id = unitList.body.unit?.[0]?.id ?? unitList.body.units[0].id;
    const resList = await api('GET', `/library/resources?courseId=${courseA1Id}`, teacherA1Token);
    const resourceA1Id = resList.body.resources[0].id as string;

    // 1. Unauthorized teacher (teacherA2 is assigned to courseA2Id, NOT courseA1Id) cannot create/update/delete units in courseA1Id
    const unauthUnitCreate = await api('POST', '/library/units', teacherA2Token, {
      courseId: courseA1Id,
      title: 'وحدة غير مصرحة في مقرر معلم آخر',
    });
    assert.equal(unauthUnitCreate.status, 403);

    const unauthUnitUpdate = await api('PUT', `/library/units/${unitA1Id}`, teacherA2Token, {
      title: 'تعديل غير مصرح للوحدة',
    });
    assert.equal(unauthUnitUpdate.status, 403);

    const unauthUnitDelete = await api('DELETE', `/library/units/${unitA1Id}`, teacherA2Token);
    assert.equal(unauthUnitDelete.status, 403);

    // 2. Unauthorized teacher (teacherA2) cannot create a resource in courseA1Id or linked to unitA1Id
    const unauthResCreateByCourse = await api('POST', '/library/resources', teacherA2Token, {
      title: 'مورد غير مصرح في مقرر أ1',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      courseId: courseA1Id,
      visibility: 'COURSE_STUDENTS',
    });
    assert.equal(unauthResCreateByCourse.status, 403);

    const unauthResCreateByUnit = await api('POST', '/library/resources', teacherA2Token, {
      title: 'مورد غير مصرح عبر وحدة أ1',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      unitId: unitA1Id,
      visibility: 'COURSE_STUDENTS',
    });
    assert.equal(unauthResCreateByUnit.status, 403);

    // 3. Unauthorized teacher (teacherA2) cannot upload a curriculum_document scoped to courseA1Id or resourceA1Id
    const unauthUploadCourse = await api('POST', '/storage/upload-url', teacherA2Token, {
      resourceType: 'curriculum_document',
      resourceId: 'lib_upload_unauth',
      filename: 'unauth.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
      customMetadata: { purpose: 'library_resource', courseId: courseA1Id },
    });
    assert.equal(unauthUploadCourse.status, 403);

    const unauthUploadResource = await api('POST', '/storage/upload-url', teacherA2Token, {
      resourceType: 'curriculum_document',
      resourceId: resourceA1Id,
      filename: 'unauth.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
    });
    assert.equal(unauthUploadResource.status, 403);

    // 4. Unauthorized teacher (teacherA2) cannot edit or delete teacherA1's resource, or move their own resource into courseA1Id
    assert.equal((await api('PUT', `/library/resources/${resourceA1Id}`, teacherA2Token, { title: 'اختراق' })).status, 403);
    assert.equal((await api('DELETE', `/library/resources/${resourceA1Id}`, teacherA2Token)).status, 403);

    const teacherA2OwnRes = await api('POST', '/library/resources', teacherA2Token, {
      title: 'مذكرة الفيزياء أ2',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      courseId: courseA2Id,
      visibility: 'COURSE_STUDENTS',
      status: 'PUBLISHED',
    });
    assert.equal(teacherA2OwnRes.status, 201);
    const resourceA2Id = teacherA2OwnRes.body.resource.id as string;

    const moveToUnauthCourse = await api('PUT', `/library/resources/${resourceA2Id}`, teacherA2Token, {
      courseId: courseA1Id,
    });
    assert.equal(moveToUnauthCourse.status, 403);

    // 5. Students and Parents cannot create/update/delete units or resources, or access staff-only stats/mine endpoints
    for (const token of [studentS1Token, parentP1Token]) {
      assert.equal((await api('POST', '/library/units', token, { courseId: courseA1Id, title: 'X' })).status, 403);
      assert.equal((await api('PUT', `/library/units/${unitA1Id}`, token, { title: 'X' })).status, 403);
      assert.equal((await api('DELETE', `/library/units/${unitA1Id}`, token)).status, 403);
      assert.equal((await api('POST', '/library/resources', token, { title: 'X', resourceType: 'DOCUMENT', format: 'pdf' })).status, 403);
      assert.equal((await api('PUT', `/library/resources/${resourceA1Id}`, token, { title: 'X' })).status, 403);
      assert.equal((await api('DELETE', `/library/resources/${resourceA1Id}`, token)).status, 403);
      assert.equal((await api('GET', '/library/resources?mine=true', token)).status, 403);
      assert.equal((await api('GET', '/library/resources/stats', token)).status, 403);
    }

    // 6. Cross-tenant isolation: Org B teacher/student cannot see or mutate Org A units or resources
    const orgBResList = await api('GET', '/library/resources', teacherB1Token);
    assert.equal(orgBResList.status, 200);
    assert.equal(orgBResList.body.resources.length, 0);
    assert.equal((await api('GET', `/library/resources/${resourceA1Id}`, teacherB1Token)).status, 404);
    assert.equal((await api('PUT', `/library/resources/${resourceA1Id}`, teacherB1Token, { title: 'X' })).status, 404);
    assert.equal((await api('DELETE', `/library/resources/${resourceA1Id}`, teacherB1Token)).status, 404);
    assert.equal((await api('GET', `/library/units/${unitA1Id}`, teacherB1Token)).status, 404);
    assert.equal((await api('GET', `/library/resources/${resourceA1Id}`, studentB1Token)).status, 404);
  });

  it('3. Student Academic Eligibility (ACTIVE student_enrollments) & Student Browse/Access/Activity', async () => {
    const resListStaff = await api('GET', '/library/resources', adminAToken);
    type LibraryResourceSummary = { id: string; courseId?: string | null; storageObjectId?: string | null; status: string; visibility: string };
    const allOrgAResources = resListStaff.body.resources as LibraryResourceSummary[];
    const resCourseA1 = allOrgAResources.find((r) => r.courseId === courseA1Id && r.status === 'PUBLISHED')!;
    const resCourseA2 = allOrgAResources.find((r) => r.courseId === courseA2Id && r.status === 'PUBLISHED')!;
    const resPublicSchool = allOrgAResources.find((r) => !r.courseId && r.visibility === 'PUBLIC_SCHOOL' && r.status === 'PUBLISHED')!;
    assert.ok(resCourseA1 && resCourseA2 && resPublicSchool);

    const termAResources = await api('GET', `/library/resources?termId=${termAId}`, adminAToken);
    assert.equal(termAResources.status, 200);
    const termAResourceIds = new Set(termAResources.body.resources.map((resource: { id: string }) => resource.id));
    assert.ok(termAResourceIds.has(resCourseA1.id));
    assert.ok(termAResourceIds.has(resCourseA2.id));
    assert.ok(!termAResourceIds.has(resPublicSchool.id));

    const termBResources = await api('GET', `/library/resources?termId=${termBId}`, adminAToken);
    assert.equal(termBResources.status, 200);
    assert.deepEqual(termBResources.body.resources, [], 'an organization must not see resources from another organization term');

    // Also create a TEACHERS_ONLY published resource
    const teacherOnlyRes = await api('POST', '/library/resources', teacherA1Token, {
      title: 'دليل المعلم السري',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      visibility: 'TEACHERS_ONLY',
      status: 'PUBLISHED',
    });
    assert.equal(teacherOnlyRes.status, 201);
    const resTeachersOnlyId = teacherOnlyRes.body.resource.id as string;

    // 1. Student S1 (ACTIVE enrollment in classroomA1Id, membership.classroom_id = NULL):
    // Must see resCourseA1 and resPublicSchool, MUST NOT see resCourseA2 or resTeachersOnlyId
    const s1List = await api('GET', '/library/resources', studentS1Token);
    assert.equal(s1List.status, 200);
    const s1Ids = new Set(s1List.body.resources.map((r: any) => r.id));
    assert.ok(s1Ids.has(resCourseA1.id), 'Student S1 with NULL membership.classroom_id but ACTIVE enrollment in classroomA1Id must see courseA1 resource');
    assert.ok(s1Ids.has(resPublicSchool.id), 'Student S1 must see school-wide PUBLIC_SCHOOL resource');
    assert.ok(!s1Ids.has(resCourseA2.id), 'Student S1 must NOT see courseA2 resource');
    assert.ok(!s1Ids.has(resTeachersOnlyId), 'Student S1 must NOT see TEACHERS_ONLY resource');

    // Filter by subjectId and search
    const s1MathFilter = await api('GET', `/library/resources?subjectId=${subjectMathAId}&search=المعادلات`, studentS1Token);
    assert.equal(s1MathFilter.status, 200);
    assert.deepEqual(s1MathFilter.body.resources.map((r: any) => r.id), [resCourseA1.id]);

    // Student S1 can open detail, download attached file, and record VIEWED / DOWNLOADED / COMPLETED activities
    assert.equal((await api('GET', `/library/resources/${resCourseA1.id}`, studentS1Token)).status, 200);
    const dlS1 = await api('GET', `/storage/download-url/${resCourseA1.storageObjectId}`, studentS1Token);
    assert.equal(dlS1.status, 200);
    assert.ok(dlS1.body.data.downloadUrl);

    for (const action of ['VIEWED', 'DOWNLOADED', 'COMPLETED'] as const) {
      const actRes = await api('POST', `/library/resources/${resCourseA1.id}/activity`, studentS1Token, { action });
      assert.equal(actRes.status, 200);
    }

    // Staff analytics reflect Student S1's activity
    const statsRes = await api('GET', '/library/resources/stats', teacherA1Token);
    assert.equal(statsRes.status, 200);
    assert.ok(statsRes.body.stats.totalViews >= 1);
    assert.ok(statsRes.body.stats.totalDownloads >= 1);
    assert.ok(statsRes.body.stats.totalCompletions >= 1);

    // 2. Student S2 (stale membership.classroom_id = classroomA1Id, but ACTIVE enrollment in classroomA2Id):
    // Must see resCourseA2 and resPublicSchool, MUST NOT see or access resCourseA1!
    const s2List = await api('GET', '/library/resources', studentS2StaleClassToken);
    assert.equal(s2List.status, 200);
    const s2Ids = new Set(s2List.body.resources.map((r: any) => r.id));
    assert.ok(s2Ids.has(resCourseA2.id), 'Student S2 must see courseA2 resource from ACTIVE enrollment');
    assert.ok(!s2Ids.has(resCourseA1.id), 'Stale membership.classroom_id must NOT grant access to courseA1 resource');
    assert.equal((await api('GET', `/library/resources/${resCourseA1.id}`, studentS2StaleClassToken)).status, 403);
    assert.equal((await api('POST', `/library/resources/${resCourseA1.id}/activity`, studentS2StaleClassToken, { action: 'VIEWED' })).status, 403);
    assert.equal((await api('GET', `/storage/download-url/${resCourseA1.storageObjectId}`, studentS2StaleClassToken)).status, 403);

    // 3. Students without valid active enrollment (S3: no enrollment, S4: TRANSFERRED, S5: SUSPENDED record):
    // Must get NO access to resources, units, activities, or downloads even when membership.classroom_id = classroomA1Id!
    for (const [label, token] of [
      ['S3 (no enrollment)', studentS3NoEnrollmentToken],
      ['S4 (TRANSFERRED enrollment)', studentS4TransferredToken],
      ['S5 (SUSPENDED student_record)', studentS5SuspendedToken],
    ] as const) {
      const listRes = await api('GET', '/library/resources', token);
      assert.equal(listRes.status, 200);
      assert.deepEqual(listRes.body.resources, [], `${label} must not see any library resources`);

      const unitsRes = await api('GET', '/library/units', token);
      assert.equal(unitsRes.status, 200);
      assert.deepEqual(unitsRes.body.units, [], `${label} must not see any curriculum units`);

      assert.equal((await api('GET', `/library/resources/${resCourseA1.id}`, token)).status, 403, `${label} must be denied courseA1 resource`);
      assert.equal((await api('GET', `/library/resources/${resPublicSchool.id}`, token)).status, 403, `${label} must be denied school resource without active enrollment`);
      assert.equal((await api('POST', `/library/resources/${resPublicSchool.id}/activity`, token, { action: 'VIEWED' })).status, 403);
      assert.equal((await api('GET', `/storage/download-url/${resCourseA1.storageObjectId}`, token)).status, 403);
    }

    // 4. Parent P1 (linked to Student S1) sees S1's eligible resources; Parent P2 (unlinked) sees none
    const p1List = await api('GET', '/library/resources', parentP1Token);
    assert.equal(p1List.status, 200);
    const p1Ids = new Set(p1List.body.resources.map((r: any) => r.id));
    assert.ok(p1Ids.has(resCourseA1.id));
    assert.ok(p1Ids.has(resPublicSchool.id));
    assert.ok(!p1Ids.has(resCourseA2.id));

    const p2List = await api('GET', '/library/resources', parentP2UnlinkedToken);
    assert.equal(p2List.status, 200);
    assert.deepEqual(p2List.body.resources, []);
  });

  it('3.1 PostgreSQL preserves lesson-linked resources through create, edit, filter, and delete', async () => {
    const unitA = await api('POST', '/library/units', teacherA1Token, {
      courseId: courseA1Id,
      title: 'وحدة ربط الدرس أ',
      isPublished: true,
    });
    const unitB = await api('POST', '/library/units', teacherA1Token, {
      courseId: courseA1Id,
      title: 'وحدة ربط الدرس ب',
      isPublished: true,
    });
    assert.equal(unitA.status, 201);
    assert.equal(unitB.status, 201);
    const unitAId = unitA.body.unit.id as string;
    const unitBId = unitB.body.unit.id as string;
    const lessonAId = `lesson_a_${courseA1Id}`;
    const lessonBId = `lesson_b_${courseA1Id}`;
    await pglite.query(
      `INSERT INTO lessons (id, organization_id, course_id, unit_id, title, content_html)
       VALUES ($1, $2, $3, $4, 'درس الربط أ', ''),
              ($5, $2, $3, $6, 'درس الربط ب', '')`,
      [lessonAId, orgAId, courseA1Id, unitAId, lessonBId, unitBId],
    );

    const created = await api('POST', '/library/resources', teacherA1Token, {
      title: 'مورد مرتبط بدرس',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      courseId: courseA1Id,
      unitId: unitAId,
      lessonId: lessonAId,
      status: 'DRAFT',
      visibility: 'PRIVATE',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const resourceId = created.body.resource.id as string;
    assert.equal(created.body.resource.lessonId, lessonAId);

    const edited = await api('PUT', `/library/resources/${resourceId}`, teacherA1Token, {
      unitId: unitBId,
      lessonId: lessonBId,
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.resource.unitId, unitBId);
    assert.equal(edited.body.resource.lessonId, lessonBId);

    const persisted = await pglite.query<{ course_id: string; unit_id: string; lesson_id: string }>(
      'SELECT course_id, unit_id, lesson_id FROM library_resources WHERE id = $1 AND organization_id = $2',
      [resourceId, orgAId],
    );
    assert.deepEqual(persisted.rows[0], {
      course_id: courseA1Id,
      unit_id: unitBId,
      lesson_id: lessonBId,
    });

    const lessonFilter = await api('GET', `/library/resources?lessonId=${lessonBId}`, adminAToken);
    assert.equal(lessonFilter.status, 200);
    assert.deepEqual(lessonFilter.body.resources.map((resource: { id: string }) => resource.id), [resourceId]);
    assert.equal((await api('DELETE', `/library/resources/${resourceId}`, teacherA1Token)).status, 200);
    assert.deepEqual(
      (await api('GET', `/library/resources?lessonId=${lessonBId}`, adminAToken)).body.resources,
      [],
    );
  });

  it('4. Gradebook and Online Assessments Modules Remain Unaffected', async () => {
    const createExam = await api('POST', '/gradebook/assessments', teacherA1Token, {
      courseId: courseA1Id,
      title: 'اختبار قصير للتأكد من عدم تأثر سجل الدرجات',
      category: 'QUIZ',
      maxScore: 5,
      status: 'DRAFT',
    });
    assert.equal(createExam.status, 201);
    const examId = createExam.body.data.id as string;

    // Manual grade of 0 on a published standard assessment works and preserves score = 0
    const publishStandard = await api('PATCH', `/gradebook/assessments/${examId}`, teacherA1Token, {
      status: 'PUBLISHED',
    });
    assert.equal(publishStandard.status, 200);

    const gradeZero = await api('POST', `/gradebook/assessments/${examId}/grades`, teacherA1Token, {
      grades: [{ studentId: studentS1Id, score: 0, feedback: 'درجة صفرية حقيقية' }],
    });
    assert.equal(gradeZero.status, 200);

    const myGrades = await api('GET', '/gradebook/my-grades', studentS1Token);
    assert.equal(myGrades.status, 200);
    type GradebookItem = { assessmentId?: string; id?: string; status?: string; score?: number };
    type GradebookCourse = { assessments?: GradebookItem[]; grades?: GradebookItem[]; items?: GradebookItem[] };
    const gradeData = myGrades.body.data as { grades?: GradebookItem[]; courses?: GradebookCourse[] };
    const allGrades = gradeData.grades ?? gradeData.courses?.flatMap((course) => (
      course.assessments ?? course.grades ?? course.items ?? []
    )) ?? [];
    const item = allGrades.find((grade) => (grade.assessmentId ?? grade.id) === examId);
    assert.ok(item);
    assert.equal(item.status, 'GRADED');
    assert.equal(item.score, 0);
  });
});
