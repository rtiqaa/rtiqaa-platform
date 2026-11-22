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
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { registerSchoolFixture } from './helpers/registerSchool.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('SIS Completion E2E in PostgreSQL (Student Affairs, Enrollments, Transfers, Academic Record, Parent Links, RBAC)', () => {
  let pglite: PGlite;
  let server: Server | undefined;
  let baseUrl: string;

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_2026_sis';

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

  async function api(token: string, method: string, path: string, body?: unknown, tenantSlug?: string) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(tenantSlug ? { 'X-Tenant-Slug': tenantSlug } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, body: json };
  }

  it('completes SIS student creation, profile editing, enrollment, classroom transfer, academic record, parent linking, and RBAC in PostgreSQL', async () => {
    await closePostgresPool();
    db.resetData();
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_sis_completion';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be active');

    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // 1. Register School A and School B
    const schoolARes = await registerSchoolFixture(`${baseUrl}/auth/register-school`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schoolName: 'مدرسة الأفق النموذجية',
        slug: `school-a-${suffix}`,
        adminName: 'مدير الأفق',
        adminEmail: `admin-a-${suffix}@example.test`,
        password: 'Password2026!',
        countryCode: 'SA',
      }),
    });
    assert.equal(schoolARes.status, 200);
    const schoolA = await schoolARes.json();
    const orgAId = schoolA.organization.id as string;
    const slugA = schoolA.organization.slug as string;
    const adminTokenA = schoolA.token as string;

    const schoolBRes = await registerSchoolFixture(`${baseUrl}/auth/register-school`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schoolName: 'مدرسة النخبة',
        slug: `school-b-${suffix}`,
        adminName: 'مدير النخبة',
        adminEmail: `admin-b-${suffix}@example.test`,
        password: 'Password2026!',
        countryCode: 'SA',
      }),
    });
    assert.equal(schoolBRes.status, 200);
    const schoolB = await schoolBRes.json();
    const slugB = schoolB.organization.slug as string;
    const adminTokenB = schoolB.token as string;

    // 2. Create academic structure in School A (Academic Year, Grade Level, Classrooms 10-A & 10-B, Subject, Course)
    const yearRes = await api(adminTokenA, 'POST', '/academic/years', {
      name: '2026-2027',
      startDate: '2026-09-01',
      endDate: '2027-06-30',
      isCurrent: true,
    }, slugA);
    assert.equal(yearRes.status, 201);
    const yearAId = yearRes.body.data.id as string;

    const gradeRes = await api(adminTokenA, 'POST', '/academic/grades', {
      name: 'الصف العاشر',
      code: 'G10',
      stage: 'HIGH',
      sequenceOrder: 10,
    }, slugA);
    assert.equal(gradeRes.status, 201);
    const grade10Id = gradeRes.body.data.id as string;

    const class10ARes = await api(adminTokenA, 'POST', '/academic/classrooms', {
      gradeLevelId: grade10Id,
      name: 'شعبة 10-أ',
      section: 'أ',
      capacity: 30,
    }, slugA);
    assert.equal(class10ARes.status, 201);
    const class10AId = class10ARes.body.data.id as string;

    const class10BRes = await api(adminTokenA, 'POST', '/academic/classrooms', {
      gradeLevelId: grade10Id,
      name: 'شعبة 10-ب',
      section: 'ب',
      capacity: 30,
    }, slugA);
    assert.equal(class10BRes.status, 201);
    const class10BId = class10BRes.body.data.id as string;

    const subjectRes = await api(adminTokenA, 'POST', '/academic/subjects', {
      name: 'الرياضيات المتقدمة',
      code: 'MATH10',
    }, slugA);
    assert.equal(subjectRes.status, 201);
    const subjectId = subjectRes.body.data.id as string;

    // Create Teacher 1 (assigned to 10-A) and Teacher 2 (assigned to 10-B)
    const teacher1Reg = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'أ. خالد المعلم',
        email: `teacher1-${suffix}@example.test`,
        password: 'Password2026!',
      }),
    });
    assert.equal(teacher1Reg.status, 201);
    const teacher1Session = await teacher1Reg.json();
    const teacher1Id = teacher1Session.user.id as string;
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE')`,
      [`mbr_t1_${suffix}`, teacher1Id, orgAId],
    );
    const teacher1Login = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': slugA },
      body: JSON.stringify({ email: `teacher1-${suffix}@example.test`, password: 'Password2026!', contextType: 'ORGANIZATION' }),
    });
    const teacher1Token = (await teacher1Login.json()).token as string;

    const termRes = await api(adminTokenA, 'POST', '/academic/terms', {
      academicYearId: yearAId,
      name: 'الفصل الدراسي الأول',
      startDate: '2026-09-01',
      endDate: '2027-01-15',
      isCurrent: true,
    }, slugA);
    assert.equal(termRes.status, 201);
    const termId = termRes.body.data.id as string;

    // Create courses in 10-A and 10-B
    const course10ARes = await api(adminTokenA, 'POST', '/courses', {
      title: 'الرياضيات للصف العاشر (10-أ)',
      code: 'MATH-10A',
      classroomId: class10AId,
      subjectId,
      termId,
      teacherId: teacher1Id,
    }, slugA);
    assert.equal(course10ARes.status, 200, JSON.stringify(course10ARes.body));
    const course10AId = course10ARes.body.data.id as string;

    const course10BRes = await api(adminTokenA, 'POST', '/courses', {
      title: 'الفيزياء للصف العاشر (10-ب)',
      code: 'PHYS-10B',
      classroomId: class10BId,
      subjectId,
      termId,
      teacherId: teacher1Id,
    }, slugA);
    assert.equal(course10BRes.status, 200, JSON.stringify(course10BRes.body));
    const course10BId = course10BRes.body.data.id as string;

    // 3. Create Student via SIS (initially unplaced)
    const createStudentRes = await api(adminTokenA, 'POST', '/students', {
      fullName: 'طارق زياد الغامدي',
      email: `student-tariq-${suffix}@example.test`,
      nationalId: '1088776655',
      dateOfBirth: '2010-05-15',
      gender: 'MALE',
      bloodType: 'O+',
      nationality: 'سعودي',
      emergencyContactName: 'زياد الغامدي',
      emergencyContactPhone: '+966501112233',
      emergencyContactRelationship: 'FATHER',
      medicalConditions: 'ربو خفيف',
      allergies: 'الفول السوداني',
      giftedProgram: true,
      classroomId: '',
      academicYearId: '',
    }, slugA);
    assert.equal(createStudentRes.status, 201, JSON.stringify(createStudentRes.body));
    const studentId = createStudentRes.body.data.student.id as string;
    assert.equal(createStudentRes.body.data.record.nationalId, '1088776655');
    assert.equal(createStudentRes.body.data.enrollment, undefined);

    // Verify PostgreSQL durability of student_records
    const dbRecordCheck = await pglite.query(
      'SELECT national_id, blood_type, gifted_program, status FROM student_records WHERE organization_id=$1 AND student_id=$2',
      [orgAId, studentId],
    );
    assert.equal(dbRecordCheck.rows.length, 1);
    assert.equal((dbRecordCheck.rows[0] as any).national_id, '1088776655');
    assert.equal((dbRecordCheck.rows[0] as any).gifted_program, true);

    // 4. Edit Student Profile via PUT /api/v1/students/:studentId/profile
    const editRes = await api(adminTokenA, 'PUT', `/students/${studentId}/profile`, {
      studentIdNumber: 'STD-2026-9001',
      bloodType: 'A+',
      medicalConditions: 'تم التعافي الكامل',
      allergies: 'لا توجد',
    }, slugA);
    assert.equal(editRes.status, 200, JSON.stringify(editRes.body));
    assert.equal(editRes.body.data.record.bloodType, 'A+');
    assert.equal(editRes.body.data.record.medicalConditions, 'تم التعافي الكامل');
    assert.equal(editRes.body.data.student.studentIdNumber, 'STD-2026-9001');

    // 5. Enroll student in Classroom 10-A / Academic Year via POST /api/v1/students/:studentId/transfer
    const enrollRes = await api(adminTokenA, 'POST', `/students/${studentId}/transfer`, {
      classroomId: class10AId,
      academicYearId: yearAId,
      rollNumber: '14',
      reason: 'التسكين الأولي في شعبة 10-أ',
      effectiveDate: '2026-09-02',
    }, slugA);
    assert.equal(enrollRes.status, 200, JSON.stringify(enrollRes.body));
    assert.equal(enrollRes.body.data.enrollment.classroomId, class10AId);
    assert.equal(enrollRes.body.data.enrollment.academicYearId, yearAId);
    assert.equal(enrollRes.body.data.enrollment.rollNumber, '14');
    assert.equal(enrollRes.body.data.enrollment.status, 'ACTIVE');
    const enrollmentId = enrollRes.body.data.enrollment.id as string;

    // 6. Verify student_enrollments is the source of truth even when organization_memberships.classroom_id is NULL or stale
    await pglite.query(
      'UPDATE organization_memberships SET classroom_id = NULL WHERE organization_id=$1 AND user_id=$2',
      [orgAId, studentId],
    );

    const listWithNullMembershipClassroom = await api(
      adminTokenA,
      'GET',
      `/students?classroomId=${class10AId}`,
      undefined,
      slugA,
    );
    assert.equal(listWithNullMembershipClassroom.status, 200);
    assert.equal(listWithNullMembershipClassroom.body.data.length, 1);
    assert.equal(listWithNullMembershipClassroom.body.data[0].id, studentId);
    assert.equal(listWithNullMembershipClassroom.body.data[0].classroomId, class10AId);
    assert.equal(listWithNullMembershipClassroom.body.data[0].rollNumber, '14');

    // Teacher 1 must also see the student via ACTIVE student_enrollments even when membership.classroom_id is NULL
    const teacherListRes = await api(teacher1Token, 'GET', '/students', undefined, slugA);
    assert.equal(teacherListRes.status, 200);
    assert.ok(teacherListRes.body.data.some((s: any) => s.id === studentId));

    // Set stale membership.classroom_id = class10BId while ACTIVE student_enrollments is in class10AId
    await pglite.query(
      'UPDATE organization_memberships SET classroom_id = $3 WHERE organization_id=$1 AND user_id=$2',
      [orgAId, studentId, class10BId],
    );
    const list10BStale = await api(adminTokenA, 'GET', `/students?classroomId=${class10BId}`, undefined, slugA);
    assert.equal(list10BStale.status, 200);
    assert.equal(
      list10BStale.body.data.some((s: any) => s.id === studentId),
      false,
      'stale organization_memberships.classroom_id must not cause student to appear in classroom 10-B',
    );

    // Dossier must resolve academicCourses from ACTIVE student_enrollments (class10AId -> MATH-10A, not PHYS-10B)
    const dossier10ARes = await api(adminTokenA, 'GET', `/students/${studentId}/dossier`, undefined, slugA);
    assert.equal(dossier10ARes.status, 200);
    assert.equal(dossier10ARes.body.data.currentEnrollment.classroomId, class10AId);
    assert.equal(dossier10ARes.body.data.student.classroomId, class10AId);
    assert.equal(dossier10ARes.body.data.academicCourses.length, 1);
    assert.equal(dossier10ARes.body.data.academicCourses[0].id, course10AId);
    assert.equal(dossier10ARes.body.data.academicCourses[0].title, 'الرياضيات للصف العاشر (10-أ)');

    // 7. Safe Classroom Transfer from 10-A to 10-B
    const transferRes = await api(adminTokenA, 'POST', `/students/${studentId}/transfer`, {
      classroomId: class10BId,
      academicYearId: yearAId,
      rollNumber: '07',
      reason: 'نقل الطالب إلى شعبة 10-ب لتوزيع الكثافة',
      effectiveDate: '2026-10-01',
    }, slugA);
    assert.equal(transferRes.status, 200, JSON.stringify(transferRes.body));
    assert.equal(transferRes.body.data.enrollment.id, enrollmentId, 'same-year classroom transfer reuses canonical enrollment');
    assert.equal(transferRes.body.data.enrollment.classroomId, class10BId);
    assert.equal(transferRes.body.data.enrollment.rollNumber, '07');
    assert.equal(transferRes.body.data.enrollment.status, 'ACTIVE');

    const dossier10BRes = await api(adminTokenA, 'GET', `/students/${studentId}/dossier`, undefined, slugA);
    assert.equal(dossier10BRes.status, 200);
    assert.equal(dossier10BRes.body.data.currentEnrollment.classroomId, class10BId);
    assert.equal(dossier10BRes.body.data.academicCourses.length, 1);
    assert.equal(dossier10BRes.body.data.academicCourses[0].id, course10BId);
    assert.ok(dossier10BRes.body.data.placementHistory.length >= 2, 'placement history must record transfer');

    // 8. Change enrollment status and restore it
    const suspendEnrRes = await api(adminTokenA, 'PUT', `/academic/enrollments/${enrollmentId}`, {
      status: 'SUSPENDED',
    }, slugA);
    assert.equal(suspendEnrRes.status, 200);
    assert.equal(suspendEnrRes.body.data.status, 'SUSPENDED');

    const reactivateEnrRes = await api(adminTokenA, 'PUT', `/academic/enrollments/${enrollmentId}`, {
      status: 'ACTIVE',
      rollNumber: '08',
    }, slugA);
    assert.equal(reactivateEnrRes.status, 200);
    assert.equal(reactivateEnrRes.body.data.status, 'ACTIVE');
    assert.equal(reactivateEnrRes.body.data.rollNumber, '08');

    // 9. Link Student to Parent and verify relationship in Dossier, Directory, and Parent access
    const parentReg = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'زياد الغامدي (ولي أمر)',
        email: `parent-ziyad-${suffix}@example.test`,
        password: 'Password2026!',
        phone: '+966501112233',
      }),
    });
    assert.equal(parentReg.status, 201);
    const parentSession = await parentReg.json();
    const parentId = parentSession.user.id as string;
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status)
       VALUES ($1, $2, $3, 'PARENT', 'ACTIVE')`,
      [`mbr_p1_${suffix}`, parentId, orgAId],
    );
    const parentLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': slugA },
      body: JSON.stringify({ email: `parent-ziyad-${suffix}@example.test`, password: 'Password2026!', contextType: 'ORGANIZATION' }),
    });
    const parentToken = (await parentLogin.json()).token as string;

    // Before linking, parent cannot access student dossier
    const unlinkedParentDossier = await api(parentToken, 'GET', `/students/${studentId}/dossier`, undefined, slugA);
    assert.equal(unlinkedParentDossier.status, 403);

    // Admin links parent to student
    const linkRes = await api(adminTokenA, 'POST', '/academic/parent-links', {
      parentId,
      studentId,
      relationship: 'FATHER',
      isEmergencyContact: true,
    }, slugA);
    assert.equal(linkRes.status, 201, JSON.stringify(linkRes.body));
    assert.equal(linkRes.body.data.relationship, 'FATHER');
    assert.equal(linkRes.body.data.parentName, 'زياد الغامدي (ولي أمر)');

    // Linked parent can now view student dossier and sees relationship properly
    const linkedParentDossier = await api(parentToken, 'GET', `/students/${studentId}/dossier`, undefined, slugA);
    assert.equal(linkedParentDossier.status, 200);
    assert.equal(linkedParentDossier.body.data.parents.length, 1);
    assert.equal(linkedParentDossier.body.data.parents[0].parentId, parentId);
    assert.equal(linkedParentDossier.body.data.parents[0].relationship, 'FATHER');

    // Directory also includes linked parent details
    const directoryWithParent = await api(adminTokenA, 'GET', '/students', undefined, slugA);
    assert.equal(directoryWithParent.status, 200);
    const studentInDir = directoryWithParent.body.data.find((s: any) => s.id === studentId);
    assert.ok(studentInDir);
    assert.equal(studentInDir.parents.length, 1);
    assert.equal(studentInDir.parents[0].relationship, 'FATHER');

    // 10. RBAC & Multi-Tenant Isolation checks
    // Teacher cannot transfer student classroom
    const teacherTransferAttempt = await api(teacher1Token, 'POST', `/students/${studentId}/transfer`, {
      classroomId: class10AId,
    }, slugA);
    assert.equal(teacherTransferAttempt.status, 403);

    // Admin of School B cannot view or modify School A student
    const crossTenantDossier = await api(adminTokenB, 'GET', `/students/${studentId}/dossier`, undefined, slugB);
    assert.equal(crossTenantDossier.status, 404);

    const crossTenantTransfer = await api(adminTokenB, 'POST', `/students/${studentId}/transfer`, {
      classroomId: class10AId,
    }, slugB);
    assert.equal(crossTenantTransfer.status, 404);
  });
});
