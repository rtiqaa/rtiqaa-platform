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

describe('Academic Content Completion: Courses, Curriculum, Units & Lessons (PostgreSQL Durable)', () => {
  let pglite: PGlite;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;

  let orgId: string;
  let otherOrgId: string;
  let yearId: string;
  let termId: string;
  let gradeId: string;
  let classAId: string;
  let classBId: string;
  let subjectMathId: string;
  let subjectPhysicsId: string;

  let adminId: string;
  let primaryTeacherId: string;
  let assignedTeacherId: string;
  let unauthorizedTeacherId: string;
  let enrolledNullClassStudentId: string;
  let enrolledStaleClassStudentId: string;
  let unenrolledWithClassStudentId: string;
  let parentId: string;
  let otherTenantAdminId: string;

  let adminToken: string;
  let primaryTeacherToken: string;
  let assignedTeacherToken: string;
  let unauthorizedTeacherToken: string;
  let enrolledNullClassStudentToken: string;
  let enrolledStaleClassStudentToken: string;
  let unenrolledWithClassStudentToken: string;
  let parentToken: string;
  let otherTenantAdminToken: string;

  function makeToken(userId: string, organizationId: string, role: UserRole, memId: string): string {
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
      organizationId,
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

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_academic_e2e';
    process.env.ONLINE_ASSESSMENTS_SCHEMA_READY = 'true';
    process.env.ONLINE_ASSESSMENTS_ENABLED = 'true';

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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_academic_content_e2e';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const sfx = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    orgId = `org_acad_${sfx}`;
    otherOrgId = `org_other_${sfx}`;
    yearId = `year_acad_${sfx}`;
    termId = `term_acad_${sfx}`;
    gradeId = `grade_acad_${sfx}`;
    classAId = `class_a_${sfx}`;
    classBId = `class_b_${sfx}`;
    subjectMathId = `subj_math_${sfx}`;
    subjectPhysicsId = `subj_phys_${sfx}`;

    adminId = `usr_admin_${sfx}`;
    primaryTeacherId = `usr_t_primary_${sfx}`;
    assignedTeacherId = `usr_t_assigned_${sfx}`;
    unauthorizedTeacherId = `usr_t_unauth_${sfx}`;
    enrolledNullClassStudentId = `usr_s_nullclass_${sfx}`;
    enrolledStaleClassStudentId = `usr_s_staleclass_${sfx}`;
    unenrolledWithClassStudentId = `usr_s_unenrolled_${sfx}`;
    parentId = `usr_parent_${sfx}`;
    otherTenantAdminId = `usr_other_admin_${sfx}`;

    await pglite.query(
      `INSERT INTO organizations (id, slug, name, is_active)
       VALUES ($1, $2, 'مدرسة المحتوى الأكاديمي', TRUE),
              ($3, $4, 'مدرسة أخرى معزولة', TRUE)`,
      [orgId, `acad-${sfx}`, otherOrgId, `other-${sfx}`],
    );

    await pglite.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, '2026-2027', '2026-09-01', '2027-06-30', TRUE)`,
      [yearId, orgId],
    );

    await pglite.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, $3, 'الفصل الأول', '2026-09-01', '2027-01-31', TRUE)`,
      [termId, orgId, yearId],
    );

    await pglite.query(
      `INSERT INTO grade_levels (id, organization_id, name, sequence_order)
       VALUES ($1, $2, 'الصف العاشر', 10)`,
      [gradeId, orgId],
    );

    await pglite.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
       VALUES ($1, $2, $3, 'العاشر - أ', 30),
              ($4, $2, $3, 'العاشر - ب', 30)`,
      [classAId, orgId, gradeId, classBId],
    );

    await pglite.query(
      `INSERT INTO subjects (id, organization_id, name, code, description)
       VALUES ($1, $2, 'الرياضيات', $3, 'مادة الرياضيات للصف العاشر'),
              ($4, $2, 'الفيزياء', $5, 'مادة الفيزياء للصف العاشر')`,
      [subjectMathId, orgId, `MATH-${sfx}`, subjectPhysicsId, `PHYS-${sfx}`],
    );

    const usersToCreate: Array<[string, string, UserRole]> = [
      [adminId, 'مدير المدرسة', 'ORG_ADMIN'],
      [primaryTeacherId, 'المعلم الأساسي', 'TEACHER'],
      [assignedTeacherId, 'المعلم المسند عبر التكليفات', 'TEACHER'],
      [unauthorizedTeacherId, 'معلم غير مفوض', 'TEACHER'],
      [enrolledNullClassStudentId, 'طالب مسجل بعضوية بدون فصل', 'STUDENT'],
      [enrolledStaleClassStudentId, 'طالب مسجل بعضوية فصل قديم', 'STUDENT'],
      [unenrolledWithClassStudentId, 'طالب غير مسجل أكاديمياً', 'STUDENT'],
      [parentId, 'ولي أمر الطالب الأول', 'PARENT'],
      [otherTenantAdminId, 'مدير مدرسة أخرى', 'ORG_ADMIN'],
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
              ($8, $9, $3, 'TEACHER', 'ACTIVE', NULL),
              ($10, $11, $3, 'STUDENT', 'ACTIVE', NULL),
              ($12, $13, $3, 'STUDENT', 'ACTIVE', $14),
              ($15, $16, $3, 'STUDENT', 'ACTIVE', $17),
              ($18, $19, $3, 'PARENT', 'ACTIVE', NULL),
              ($20, $21, $22, 'ORG_ADMIN', 'ACTIVE', NULL)`,
      [
        `mem_adm_${sfx}`, adminId, orgId,
        `mem_tp_${sfx}`, primaryTeacherId,
        `mem_ta_${sfx}`, assignedTeacherId,
        `mem_tu_${sfx}`, unauthorizedTeacherId,
        `mem_s1_${sfx}`, enrolledNullClassStudentId,
        `mem_s2_${sfx}`, enrolledStaleClassStudentId, classBId,
        `mem_s3_${sfx}`, unenrolledWithClassStudentId, classAId,
        `mem_p1_${sfx}`, parentId,
        `mem_oadm_${sfx}`, otherTenantAdminId, otherOrgId,
      ],
    );

    for (const [stuId, natId] of [
      [enrolledNullClassStudentId, `101_${sfx}`],
      [enrolledStaleClassStudentId, `102_${sfx}`],
      [unenrolledWithClassStudentId, `103_${sfx}`],
    ] as const) {
      await pglite.query(
        `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
         VALUES ($1, $2, $3, $4, '2010-05-01', 'MALE', '2026-09-01', 'ولي أمر', '+966500000000', 'FATHER', 'ACTIVE')`,
        [`srec_${stuId}`, orgId, stuId, natId],
      );
    }

    // ACTIVE student_enrollments ONLY for Student 1 and Student 2 in classAId
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, roll_number, status)
       VALUES ($1, $2, $3, $4, $5, 'R-01', 'ACTIVE'),
              ($6, $2, $7, $4, $5, 'R-02', 'ACTIVE')`,
      [
        `enr_s1_${sfx}`, orgId, enrolledNullClassStudentId, classAId, yearId,
        `enr_s2_${sfx}`, enrolledStaleClassStudentId,
      ],
    );

    // Link Parent to Student 1
    await pglite.query(
      `INSERT INTO parent_student_links (id, organization_id, parent_id, student_id, relationship, is_emergency_contact)
       VALUES ($1, $2, $3, $4, 'FATHER', TRUE)`,
      [`plink_${sfx}`, orgId, parentId, enrolledNullClassStudentId],
    );

    adminToken = makeToken(adminId, orgId, 'ORG_ADMIN', `mem_adm_${sfx}`);
    primaryTeacherToken = makeToken(primaryTeacherId, orgId, 'TEACHER', `mem_tp_${sfx}`);
    assignedTeacherToken = makeToken(assignedTeacherId, orgId, 'TEACHER', `mem_ta_${sfx}`);
    unauthorizedTeacherToken = makeToken(unauthorizedTeacherId, orgId, 'TEACHER', `mem_tu_${sfx}`);
    enrolledNullClassStudentToken = makeToken(enrolledNullClassStudentId, orgId, 'STUDENT', `mem_s1_${sfx}`);
    enrolledStaleClassStudentToken = makeToken(enrolledStaleClassStudentId, orgId, 'STUDENT', `mem_s2_${sfx}`);
    unenrolledWithClassStudentToken = makeToken(unenrolledWithClassStudentId, orgId, 'STUDENT', `mem_s3_${sfx}`);
    parentToken = makeToken(parentId, orgId, 'PARENT', `mem_p1_${sfx}`);
    otherTenantAdminToken = makeToken(otherTenantAdminId, otherOrgId, 'ORG_ADMIN', `mem_oadm_${sfx}`);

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

  let mathCourseId = '';
  let classBCourseId = '';
  let unit1Id = '';
  let unit2Id = '';
  let unpublishedUnitId = '';
  let lesson1Id = '';
  let lesson2Id = '';
  let draftLessonId = '';
  let lessonInUnpublishedUnitId = '';
  let libraryResourceId = '';

  it('1. Admin course CRUD: creates courses in PostgreSQL, validates references, and updates course metadata', async () => {
    const createRes = await api('POST', '/courses', adminToken, {
      title: 'الرياضيات للصف العاشر - أ',
      subjectId: subjectMathId,
      classroomId: classAId,
      termId,
      teacherId: primaryTeacherId,
      description: 'مقرر الجبر والهندسة التحليلية',
    });
    assert.equal(createRes.status, 200, JSON.stringify(createRes.body));
    assert.equal(createRes.body.success, true);
    mathCourseId = createRes.body.data.id;
    assert.ok(mathCourseId);
    assert.equal(createRes.body.data.subjectName, 'الرياضيات');
    assert.equal(createRes.body.data.classroomName, 'العاشر - أ');
    assert.equal(createRes.body.data.teacherName, 'المعلم الأساسي');

    // Verify course is persisted in PostgreSQL and NOT in in-memory db
    assert.equal(db.getCourseById(mathCourseId, orgId), undefined);

    const createBRes = await api('POST', '/courses', adminToken, {
      title: 'الفيزياء للصف العاشر - ب',
      subjectId: subjectPhysicsId,
      classroomId: classBId,
      termId,
      teacherId: primaryTeacherId,
      description: 'مقرر الفيزياء للشعبة ب',
    });
    assert.equal(createBRes.status, 200);
    classBCourseId = createBRes.body.data.id;

    const updateRes = await api('PUT', `/courses/${mathCourseId}`, adminToken, {
      title: 'الرياضيات المتقدمة للصف العاشر - أ',
      description: 'مقرر الجبر والهندسة التحليلية المحدث',
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.data.title, 'الرياضيات المتقدمة للصف العاشر - أ');
    assert.equal(updateRes.body.data.description, 'مقرر الجبر والهندسة التحليلية المحدث');
  });

  it('2. Teacher assignment & scope: teacher assigned via ACTIVE teacher_assignments sees and manages course even when courses.teacher_id != teacher.id, while unauthorized teacher gets 403', async () => {
    const beforeCoursesRes = await api('GET', '/courses', assignedTeacherToken);
    assert.equal(beforeCoursesRes.status, 200);
    assert.equal(beforeCoursesRes.body.data.length, 0);

    const beforeDetailRes = await api('GET', `/courses/${mathCourseId}`, assignedTeacherToken);
    assert.equal(beforeDetailRes.status, 403);

    // Admin creates ACTIVE teacher_assignment for assignedTeacherId on mathCourseId (courses.teacher_id remains primaryTeacherId)
    const assignRes = await api('POST', '/academic/teacher-assignments', adminToken, {
      teacherId: assignedTeacherId,
      courseId: mathCourseId,
      subjectId: subjectMathId,
      classroomId: classAId,
      academicYearId: yearId,
      role: 'ASSISTANT_TEACHER',
      weeklyHours: 4,
    });
    assert.ok([200, 201].includes(assignRes.status), JSON.stringify(assignRes.body));

    const pgCourse = await pglite.query<{ teacher_id: string }>(`SELECT teacher_id FROM courses WHERE id = $1`, [mathCourseId]);
    assert.equal(pgCourse.rows[0].teacher_id, primaryTeacherId);

    const afterCoursesRes = await api('GET', '/courses', assignedTeacherToken);
    assert.equal(afterCoursesRes.status, 200);
    assert.deepEqual(
      afterCoursesRes.body.data.map((c: { id: string }) => c.id),
      [mathCourseId],
    );

    const afterDetailRes = await api('GET', `/courses/${mathCourseId}`, assignedTeacherToken);
    assert.equal(afterDetailRes.status, 200);
    assert.equal(afterDetailRes.body.data.id, mathCourseId);
    // Roster on GET /courses/:id uses ACTIVE student_enrollments (2 students enrolled in classAId, not unenrolledWithClassStudentId)
    assert.equal(afterDetailRes.body.data.studentsCount, 2);
    assert.deepEqual(
      afterDetailRes.body.data.students.map((s: { id: string }) => s.id).sort(),
      [enrolledNullClassStudentId, enrolledStaleClassStudentId].sort(),
    );

    // Assigned teacher can update course title/description
    const teacherUpdateRes = await api('PUT', `/courses/${mathCourseId}`, assignedTeacherToken, {
      title: 'الرياضيات المتقدمة - العاشر أ',
      description: 'تحديث الوصف بواسطة المعلم المسند',
    });
    assert.equal(teacherUpdateRes.status, 200);
    assert.equal(teacherUpdateRes.body.data.title, 'الرياضيات المتقدمة - العاشر أ');

    // Assigned teacher cannot alter structural scope fields (teacherId/classroomId/subjectId/termId)
    const teacherScopeOverrideRes = await api('PUT', `/courses/${mathCourseId}`, assignedTeacherToken, {
      classroomId: classBId,
    });
    assert.equal(teacherScopeOverrideRes.status, 403);

    // Unauthorized teacher is denied (403) on course detail and update
    const unauthDetailRes = await api('GET', `/courses/${mathCourseId}`, unauthorizedTeacherToken);
    assert.equal(unauthDetailRes.status, 403);

    const unauthUpdateRes = await api('PUT', `/courses/${mathCourseId}`, unauthorizedTeacherToken, {
      title: 'محاولة اختراق',
    });
    assert.equal(unauthUpdateRes.status, 403);
  });

  it('3. Curriculum Units lifecycle: create, edit, publish/unpublish, reorder, and RBAC enforcement', async () => {
    const u1Res = await api('POST', '/library/units', assignedTeacherToken, {
      courseId: mathCourseId,
      title: 'الوحدة الأولى: المعادلات التربيعية',
      description: 'أساسيات المعادلات التربيعية وطرق حلها',
      isPublished: true,
    });
    assert.equal(u1Res.status, 201);
    assert.equal(u1Res.body.success, true);
    unit1Id = u1Res.body.unit.id;
    assert.equal(u1Res.body.unit.orderIndex, 1);

    const u2Res = await api('POST', '/library/units', assignedTeacherToken, {
      courseId: mathCourseId,
      title: 'الوحدة الثانية: الدوال والمتباينات',
      description: 'دراسة الدوال الحقيقية',
      isPublished: true,
    });
    assert.equal(u2Res.status, 201);
    unit2Id = u2Res.body.unit.id;
    assert.equal(u2Res.body.unit.orderIndex, 2);

    const u3Res = await api('POST', '/library/units', assignedTeacherToken, {
      courseId: mathCourseId,
      title: 'الوحدة الثالثة: مسودة الهندسة',
      description: 'وحدة قيد الإعداد',
      isPublished: false,
    });
    assert.equal(u3Res.status, 201);
    unpublishedUnitId = u3Res.body.unit.id;
    assert.equal(u3Res.body.unit.orderIndex, 3);
    assert.equal(u3Res.body.unit.isPublished, false);

    // Unauthorized teacher gets 403 when listing, viewing, creating, updating, reordering, or deleting units of mathCourseId
    const unauthListUnits = await api('GET', `/library/units/course/${mathCourseId}`, unauthorizedTeacherToken);
    assert.equal(unauthListUnits.status, 403);

    const unauthGetUnit = await api('GET', `/library/units/${unit1Id}`, unauthorizedTeacherToken);
    assert.equal(unauthGetUnit.status, 403);

    const unauthCreateUnit = await api('POST', '/library/units', unauthorizedTeacherToken, {
      courseId: mathCourseId,
      title: 'وحدة غير مصرحة',
    });
    assert.equal(unauthCreateUnit.status, 403);

    const unauthReorderUnit = await api('PUT', `/library/units/course/${mathCourseId}/order`, unauthorizedTeacherToken, {
      unitIds: [unit2Id, unit1Id, unpublishedUnitId],
    });
    assert.equal(unauthReorderUnit.status, 403);

    // Assigned teacher reorders units: [unit2Id, unit1Id, unpublishedUnitId]
    const reorderRes = await api('PUT', `/library/units/course/${mathCourseId}/order`, assignedTeacherToken, {
      unitIds: [unit2Id, unit1Id, unpublishedUnitId],
    });
    assert.equal(reorderRes.status, 200);
    assert.deepEqual(
      reorderRes.body.units.map((u: { id: string; orderIndex: number }) => ({ id: u.id, orderIndex: u.orderIndex })),
      [
        { id: unit2Id, orderIndex: 1 },
        { id: unit1Id, orderIndex: 2 },
        { id: unpublishedUnitId, orderIndex: 3 },
      ],
    );

    // Edit unit metadata
    const editUnitRes = await api('PUT', `/library/units/${unit1Id}`, assignedTeacherToken, {
      title: 'الوحدة الأولى: المعادلات التربيعية المتقدمة',
    });
    assert.equal(editUnitRes.status, 200);
    assert.equal(editUnitRes.body.unit.title, 'الوحدة الأولى: المعادلات التربيعية المتقدمة');
  });

  it('4. Lessons lifecycle: create with unit & library resource links, edit, reorder, draft/publish, and RBAC enforcement', async () => {
    const libRes = await api('POST', '/library/resources', assignedTeacherToken, {
      title: 'ملخص قوانين المعادلات التربيعية',
      description: 'مرجع شامل للدرس الأول',
      resourceType: 'EXTERNAL_LINK',
      format: 'URL',
      externalUrl: 'https://example.edu/quadratic-summary.pdf',
      subjectId: subjectMathId,
      gradeLevelId: gradeId,
      courseId: mathCourseId,
      unitId: unit1Id,
      visibility: 'COURSE_STUDENTS',
      status: 'PUBLISHED',
    });
    assert.equal(libRes.status, 201, JSON.stringify(libRes.body));
    libraryResourceId = libRes.body.resource.id;

    // Create Lesson 1 linked to unit1Id and libraryResourceId
    const l1Res = await api('POST', '/lessons', assignedTeacherToken, {
      courseId: mathCourseId,
      unitId: unit1Id,
      resourceIds: [libraryResourceId],
      title: 'الدرس الأول: حل المعادلة التربيعية بالتحليل',
      contentHtml: '<p>شرح تفصيلي لطريقة التحليل إلى عوامل.</p>',
      mediaUrl: 'https://example.edu/quadratic.png',
      attachments: [{ name: 'ورقة عمل 1.pdf', url: 'https://example.edu/ws1.pdf', size: '240 KB' }],
      isPublished: true,
    });
    assert.equal(l1Res.status, 200, JSON.stringify(l1Res.body));
    lesson1Id = l1Res.body.data.id;
    assert.equal(l1Res.body.data.unitId, unit1Id);
    assert.equal(l1Res.body.data.unitTitle, 'الوحدة الأولى: المعادلات التربيعية المتقدمة');
    assert.deepEqual(l1Res.body.data.resourceIds, [libraryResourceId]);
    assert.equal(l1Res.body.data.orderIndex, 1);

    // Create Lesson 2 linked to unit2Id (published)
    const l2Res = await api('POST', '/lessons', primaryTeacherToken, {
      courseId: mathCourseId,
      unitId: unit2Id,
      title: 'الدرس الثاني: القانون العام والمميز',
      contentHtml: '<p>استخدام القانون العام لحل المعادلات.</p>',
      isPublished: true,
    });
    assert.equal(l2Res.status, 200);
    lesson2Id = l2Res.body.data.id;
    assert.equal(l2Res.body.data.orderIndex, 2);

    // Create Lesson 3 as a DRAFT (isPublished = false)
    const l3Res = await api('POST', '/lessons', assignedTeacherToken, {
      courseId: mathCourseId,
      unitId: unit1Id,
      title: 'الدرس الثالث: مسودة الأعداد المركبة',
      contentHtml: '<p>محتوى مسودة غير منشور للطلاب.</p>',
      isPublished: false,
    });
    assert.equal(l3Res.status, 200);
    draftLessonId = l3Res.body.data.id;
    assert.equal(l3Res.body.data.isPublished, false);

    // Create Lesson 4 marked isPublished = true, but inside unpublishedUnitId
    const l4Res = await api('POST', '/lessons', assignedTeacherToken, {
      courseId: mathCourseId,
      unitId: unpublishedUnitId,
      title: 'الدرس الرابع: درس داخل وحدة غير منشورة',
      contentHtml: '<p>لا ينبغي أن يظهر للطالب طالما الوحدة غير منشورة.</p>',
      isPublished: true,
    });
    assert.equal(l4Res.status, 200);
    lessonInUnpublishedUnitId = l4Res.body.data.id;

    // Reject linking a lesson to a unit from a different course
    const otherCourseUnitRes = await api('POST', '/library/units', adminToken, {
      courseId: classBCourseId,
      title: 'وحدة الفيزياء',
    });
    assert.equal(otherCourseUnitRes.status, 201);
    const wrongCourseUnitId = otherCourseUnitRes.body.unit.id;

    const badUnitLessonRes = await api('POST', '/lessons', assignedTeacherToken, {
      courseId: mathCourseId,
      unitId: wrongCourseUnitId,
      title: 'درس بوحدة خاطئة',
      contentHtml: '<p>محتوى</p>',
    });
    assert.equal(badUnitLessonRes.status, 400);
    assert.equal(badUnitLessonRes.body.error, 'INVALID_UNIT');

    // Reorder lessons in mathCourseId
    const reorderLessonsRes = await api('PUT', `/lessons/course/${mathCourseId}/order`, assignedTeacherToken, {
      lessonIds: [lesson2Id, lesson1Id, draftLessonId, lessonInUnpublishedUnitId],
    });
    assert.equal(reorderLessonsRes.status, 200);
    assert.deepEqual(
      reorderLessonsRes.body.data.map((l: { id: string; orderIndex: number }) => ({ id: l.id, orderIndex: l.orderIndex })),
      [
        { id: lesson2Id, orderIndex: 1 },
        { id: lesson1Id, orderIndex: 2 },
        { id: draftLessonId, orderIndex: 3 },
        { id: lessonInUnpublishedUnitId, orderIndex: 4 },
      ],
    );

    // Unauthorized teacher is denied (403) on lessons
    const unauthLessonsRes = await api('GET', `/lessons/course/${mathCourseId}`, unauthorizedTeacherToken);
    assert.equal(unauthLessonsRes.status, 403);

    const unauthEditLessonRes = await api('PUT', `/lessons/${lesson1Id}`, unauthorizedTeacherToken, {
      title: 'اختراق',
    });
    assert.equal(unauthEditLessonRes.status, 403);
  });

  it('5. Student & Parent academic eligibility: ACTIVE student_enrollments is sole source of truth, NULL/stale membership.classroom_id never blocks or grants access, and unpublished units/lessons are hidden', async () => {
    // Student 1 (ACTIVE enrollment in classAId, NULL membership.classroom_id)
    const s1CoursesRes = await api('GET', '/courses', enrolledNullClassStudentToken);
    assert.equal(s1CoursesRes.status, 200);
    assert.deepEqual(
      s1CoursesRes.body.data.map((c: { id: string }) => c.id),
      [mathCourseId],
    );

    const s1UnitsRes = await api('GET', `/library/units/course/${mathCourseId}`, enrolledNullClassStudentToken);
    assert.equal(s1UnitsRes.status, 200);
    assert.deepEqual(
      s1UnitsRes.body.units.map((u: { id: string }) => u.id),
      [unit2Id, unit1Id],
    );

    const s1LessonsRes = await api('GET', `/lessons/course/${mathCourseId}`, enrolledNullClassStudentToken);
    assert.equal(s1LessonsRes.status, 200);
    assert.deepEqual(
      s1LessonsRes.body.data.map((l: { id: string }) => l.id),
      [lesson2Id, lesson1Id],
    );

    const s1DraftLessonRes = await api('GET', `/lessons/${draftLessonId}`, enrolledNullClassStudentToken);
    assert.equal(s1DraftLessonRes.status, 403);

    const s1UnpubUnitLessonRes = await api('GET', `/lessons/${lessonInUnpublishedUnitId}`, enrolledNullClassStudentToken);
    assert.equal(s1UnpubUnitLessonRes.status, 403);

    // Student 2 (ACTIVE enrollment in classAId, stale membership.classroom_id = classBId)
    const s2CoursesRes = await api('GET', '/courses', enrolledStaleClassStudentToken);
    assert.equal(s2CoursesRes.status, 200);
    assert.deepEqual(
      s2CoursesRes.body.data.map((c: { id: string }) => c.id),
      [mathCourseId],
    );

    const s2LessonsRes = await api('GET', `/lessons/course/${mathCourseId}`, enrolledStaleClassStudentToken);
    assert.equal(s2LessonsRes.status, 200);
    assert.deepEqual(
      s2LessonsRes.body.data.map((l: { id: string }) => l.id),
      [lesson2Id, lesson1Id],
    );

    // Student 2 is DENIED access to classBCourseId despite membership.classroom_id = classBId
    const s2StaleCourseDetail = await api('GET', `/courses/${classBCourseId}`, enrolledStaleClassStudentToken);
    assert.equal(s2StaleCourseDetail.status, 403);

    const s2StaleCourseLessons = await api('GET', `/lessons/course/${classBCourseId}`, enrolledStaleClassStudentToken);
    assert.equal(s2StaleCourseLessons.status, 403);

    // Student 3 (membership.classroom_id = classAId, but NO ACTIVE student_enrollments) gets NO access
    const s3CoursesRes = await api('GET', '/courses', unenrolledWithClassStudentToken);
    assert.equal(s3CoursesRes.status, 200);
    assert.equal(s3CoursesRes.body.data.length, 0);

    const s3CourseDetail = await api('GET', `/courses/${mathCourseId}`, unenrolledWithClassStudentToken);
    assert.equal(s3CourseDetail.status, 403);

    const s3UnitsRes = await api('GET', `/library/units/course/${mathCourseId}`, unenrolledWithClassStudentToken);
    assert.equal(s3UnitsRes.status, 403);

    const s3LessonsRes = await api('GET', `/lessons/course/${mathCourseId}`, unenrolledWithClassStudentToken);
    assert.equal(s3LessonsRes.status, 403);

    // Linked Parent can view their child's enrolled course, published units, and published lessons (read-only)
    const parentCoursesRes = await api('GET', '/courses', parentToken);
    assert.equal(parentCoursesRes.status, 200);
    assert.deepEqual(
      parentCoursesRes.body.data.map((c: { id: string }) => c.id),
      [mathCourseId],
    );

    const parentCourseDetailRes = await api('GET', `/courses/${mathCourseId}`, parentToken);
    assert.equal(parentCourseDetailRes.status, 200);
    assert.deepEqual(
      parentCourseDetailRes.body.data.units.map((u: { id: string }) => u.id),
      [unit2Id, unit1Id],
    );
    assert.deepEqual(
      parentCourseDetailRes.body.data.lessons.map((l: { id: string }) => l.id),
      [lesson2Id, lesson1Id],
    );
  });

  it('6. Cross-tenant isolation & safe delete integrity across units, lessons, and courses', async () => {
    const crossCourseRes = await api('GET', `/courses/${mathCourseId}`, otherTenantAdminToken);
    assert.equal(crossCourseRes.status, 404);

    const crossUnitsRes = await api('GET', `/library/units/course/${mathCourseId}`, otherTenantAdminToken);
    assert.equal(crossUnitsRes.status, 404);

    const crossLessonsRes = await api('GET', `/lessons/course/${mathCourseId}`, otherTenantAdminToken);
    assert.equal(crossLessonsRes.status, 404);

    // Deleting a unit safely unlinks its lessons (sets unit_id = NULL) and re-indexes remaining units
    const deleteUnitRes = await api('DELETE', `/library/units/${unpublishedUnitId}`, assignedTeacherToken);
    assert.equal(deleteUnitRes.status, 200);

    const lessonAfterUnitDelete = await api('GET', `/lessons/${lessonInUnpublishedUnitId}`, assignedTeacherToken);
    assert.equal(lessonAfterUnitDelete.status, 200);
    assert.equal(lessonAfterUnitDelete.body.data.unitId, undefined);

    // Deleting a lesson re-indexes remaining lessons and unlinks library resources pointing to it
    const deleteLessonRes = await api('DELETE', `/lessons/${lessonInUnpublishedUnitId}`, assignedTeacherToken);
    assert.equal(deleteLessonRes.status, 200);

    // Deleting a course with no student submissions/attendance succeeds cleanly
    const deleteCourseBRes = await api('DELETE', `/courses/${classBCourseId}`, adminToken);
    assert.equal(deleteCourseBRes.status, 200);
    assert.equal(deleteCourseBRes.body.success, true);

    // Compatibility check: creating an assignment & student submission on mathCourseId protects mathCourseId from accidental deletion
    const assignCreateRes = await api('POST', '/assignments', assignedTeacherToken, {
      courseId: mathCourseId,
      title: 'واجب المعادلات التربيعية',
      description: 'حل التمارين 1 إلى 5',
      maxScore: 20,
      dueDate: '2026-12-01',
    });
    assert.ok([200, 201].includes(assignCreateRes.status), JSON.stringify(assignCreateRes.body));
    const assignmentId = assignCreateRes.body.data.id;

    const submitRes = await api('POST', `/assignments/${assignmentId}/submit`, enrolledNullClassStudentToken, {
      submissionText: 'حل الطالب الأول للتمارين',
    });
    assert.ok([200, 201].includes(submitRes.status), JSON.stringify(submitRes.body));

    // Attempting to delete mathCourseId while it has student submissions returns 400 COURSE_DELETE_RESTRICTED
    const blockedCourseDeleteRes = await api('DELETE', `/courses/${mathCourseId}`, adminToken);
    assert.equal(blockedCourseDeleteRes.status, 400);
    assert.equal(blockedCourseDeleteRes.body.error, 'COURSE_DELETE_RESTRICTED');
  });
});
