import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import { build } from 'esbuild';
import express from 'express';
import pg from 'pg';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { platformApiRouter } from '../server/platform/index.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap((child) => {
    if (!React.isValidElement<any>(child)) return [];
    const element = child as React.ReactElement<any>;
    return [element, ...elements(element.props.children)];
  });
}

async function mountGradebookPage(
  user: { id: string; role: string; organizationId: string; fullName?: string },
  apiOverrides: Record<string, any>,
) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  let disposed = false;
  const cleanup = new Map<number, () => void>();
  const auth: any = {
    user: { id: user.id, role: user.role, organizationId: user.organizationId, fullName: user.fullName ?? user.id },
    activeContext: { organizationId: user.organizationId, role: user.role },
  };
  const hooks = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[index],
        (value: any) => {
          if (disposed) return;
          slots[index] = typeof value === 'function' ? value(slots[index]) : value;
          dirty = true;
        },
      ];
    },
    useRef(current: any) {
      const index = cursor++;
      return (slots[index] ||= { current });
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((dep, i) => !Object.is(dep, slots[index][i]))) {
        queued.push(() => {
          cleanup.get(index)?.();
          const dispose = effect();
          if (typeof dispose === 'function') cleanup.set(index, dispose);
        });
      }
      slots[index] = deps;
    },
  };

  const api: any = {
    getCourses: async () => ({ data: [] }),
    getCourseGradebook: async () => ({ data: { course: {}, students: [], assessments: [], classAveragePercentage: 0 } }),
    getAssessments: async () => ({ data: [] }),
    getAssessmentGrades: async () => ({ data: { assessment: {}, roster: [] } }),
    getParentStudentLinks: async () => ({ data: [] }),
    getMyGrades: async () => {
      throw new Error('UNEXPECTED_DEFAULT_GET_MY_GRADES');
    },
    ...apiOverrides,
  };

  const result = await build({
    entryPoints: ['src/platform/pages/GradebookPage.tsx'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    plugins: [
      {
        name: 'gradebook-blocker2-ui-boundary',
        setup(builder) {
          builder.onResolve({ filter: /^gradebook-b2-boundary$/ }, () => ({ path: 'gradebook-b2-boundary', external: true }));
          builder.onResolve({ filter: /^react$/ }, (args) =>
            args.importer.endsWith('GradebookPage.tsx')
              ? { path: 'hooks', namespace: 'fixture' }
              : { path: 'react', external: true },
          );
          builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
          builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
            contents:
              args.path === 'auth'
                ? "export const usePlatformAuth = () => require('gradebook-b2-boundary').auth;"
                : args.path === 'api'
                  ? "export const platformApi = require('gradebook-b2-boundary').api;"
                  : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('gradebook-b2-boundary').hooks;",
          }));
        },
      },
    ],
  });

  const mod = { exports: {} as { GradebookPage: () => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => (name === 'gradebook-b2-boundary' ? { api, hooks, auth } : nativeRequire(name)),
    mod,
    mod.exports,
  );

  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 12; count++) {
      cursor = 0;
      dirty = false;
      queued = [];
      tree = mod.exports.GradebookPage();
      for (const effect of queued) effect();
      if (!dirty) return tree;
    }
    throw new Error('GradebookPage hooks did not settle');
  };
  const controls = () => elements(render());
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const flush = async (turns = 20) => {
    for (let turn = 0; turn < turns; turn++) {
      render();
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
      const currentMarkup = renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
      if (turn >= 2 && !currentMarkup.includes('جاري تحميل')) break;
    }
    render();
  };
  const dispose = () => {
    disposed = true;
    for (const close of cleanup.values()) close();
  };

  await flush();
  return { api, auth, render, controls, html, flush, dispose };
}

describe('Gradebook Blocker #2 — Parent & Student Gradebook View + Submission Status Accuracy (TDD)', () => {
  let pglite: PGlite;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;

  let orgAId: string;
  let orgBId: string;
  let yearAId: string;
  let yearBId: string;
  let termAId: string;
  let termBId: string;
  let classroomA1Id: string;
  let classroomB1Id: string;
  let subjectAId: string;
  let subjectBId: string;
  let courseA1Id: string;
  let courseB1Id: string;

  let teacherAId: string;
  let teacherBId: string;
  let studentChildAId: string;
  let studentChildBId: string;
  let studentUnlinkedAId: string;
  let studentOrgBId: string;

  let parentSingleAId: string;
  let parentMultiAId: string;
  let parentUnlinkedAId: string;
  let parentOrgBId: string;

  // Assessments & Assignments in Course A1
  let assessmentGradedA1Id: string;
  let assignmentMissedPastDueId: string;
  let assignmentSubmittedPastDueUngradedId: string;
  let assignmentSubmittedFutureDueUngradedId: string;
  let assignmentPendingFutureDueUnsubmittedId: string;
  let assignmentGradedZeroScoreId: string;
  let assignmentGradedWithFeedbackId: string;

  const tokens: Record<string, string> = {};

  function makeOrgToken(
    userId: string,
    orgId: string,
    role: 'TEACHER' | 'STUDENT' | 'PARENT' | 'ORG_ADMIN',
    memId: string,
  ): string {
    return generateToken(
      { id: userId, email: `${userId}@example.test`, fullName: userId, role, isActive: true, createdAt: '', updatedAt: '' },
      orgId,
      role,
      memId,
      'ORGANIZATION',
    );
  }

  async function apiRequest(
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
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_gb_b2';

    pglite = new PGlite({ extensions: { vector, uuid_ossp } });
    const stripExt = (sql: string) => sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '');
    await pglite.exec(stripExt(fs.readFileSync('src/db/schema.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/002_universal_identity_and_sis.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/003_durable_identity.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/004_attendance_session_notes.sql', 'utf8')));
    for (const version of [
      '001_initial_schema',
      '002_universal_identity_and_sis',
      '003_durable_identity',
      '004_attendance_session_notes',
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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_gradebook_blocker2';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const suffix = Math.random().toString(36).slice(2, 8);
    orgAId = `org_a_${suffix}`;
    orgBId = `org_b_${suffix}`;
    yearAId = `year_a_${suffix}`;
    yearBId = `year_b_${suffix}`;
    termAId = `term_a_${suffix}`;
    termBId = `term_b_${suffix}`;
    classroomA1Id = `class_a1_${suffix}`;
    classroomB1Id = `class_b1_${suffix}`;
    subjectAId = `subj_a_${suffix}`;
    subjectBId = `subj_b_${suffix}`;
    courseA1Id = `course_a1_${suffix}`;
    courseB1Id = `course_b1_${suffix}`;

    teacherAId = `usr_t_a_${suffix}`;
    teacherBId = `usr_t_b_${suffix}`;
    studentChildAId = `usr_ch_a_${suffix}`;
    studentChildBId = `usr_ch_b_${suffix}`;
    studentUnlinkedAId = `usr_unl_a_${suffix}`;
    studentOrgBId = `usr_stu_b_${suffix}`;

    parentSingleAId = `usr_par_1_${suffix}`;
    parentMultiAId = `usr_par_m_${suffix}`;
    parentUnlinkedAId = `usr_par_0_${suffix}`;
    parentOrgBId = `usr_par_b_${suffix}`;

    assessmentGradedA1Id = `ass_gr_a1_${suffix}`;
    assignmentMissedPastDueId = `asg_miss_${suffix}`;
    assignmentSubmittedPastDueUngradedId = `asg_sub_p_${suffix}`;
    assignmentSubmittedFutureDueUngradedId = `asg_sub_f_${suffix}`;
    assignmentPendingFutureDueUnsubmittedId = `asg_pnd_f_${suffix}`;
    assignmentGradedZeroScoreId = `asg_zero_${suffix}`;
    assignmentGradedWithFeedbackId = `asg_fb_${suffix}`;

    // 1. Organizations
    await pglite.query(
      `INSERT INTO organizations (id, slug, name, is_active)
       VALUES ($1, $2, 'مدرسة الارتقاء أ', TRUE), ($3, $4, 'مدرسة الارتقاء ب', TRUE)`,
      [orgAId, `org-a-${suffix}`, orgBId, `org-b-${suffix}`],
    );

    // 2. Academic Years & Terms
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

    // 3. Grade Levels, Classrooms, Subjects
    await pglite.query(
      `INSERT INTO grade_levels (id, organization_id, name, sequence_order)
       VALUES ($1, $2, 'الصف العاشر', 10), ($3, $4, 'الصف العاشر ب', 10)`,
      [`gl_a_${suffix}`, orgAId, `gl_b_${suffix}`, orgBId],
    );
    await pglite.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
       VALUES ($1, $2, $3, '10-A1', 30), ($4, $5, $6, '10-B1', 30)`,
      [classroomA1Id, orgAId, `gl_a_${suffix}`, classroomB1Id, orgBId, `gl_b_${suffix}`],
    );
    await pglite.query(
      `INSERT INTO subjects (id, organization_id, name, code)
       VALUES ($1, $2, 'الرياضيات المتقدمة', $3), ($4, $5, 'الفيزياء الحديثة', $6)`,
      [subjectAId, orgAId, `MATH-${suffix}`, subjectBId, orgBId, `PHYS-${suffix}`],
    );

    // 4. Users
    const usersToInsert = [
      [teacherAId, 'المعلم أحمد', 'TEACHER'],
      [teacherBId, 'المعلم خالد', 'TEACHER'],
      [studentChildAId, 'الطالب سارة بنت وليد', 'STUDENT'],
      [studentChildBId, 'الطالب عمر بن وليد', 'STUDENT'],
      [studentUnlinkedAId, 'الطالب زيد غير المرتبط', 'STUDENT'],
      [studentOrgBId, 'الطالب ياسر مدرسة ب', 'STUDENT'],
      [parentSingleAId, 'ولي الأمر لأبن واحد', 'PARENT'],
      [parentMultiAId, 'ولي الأمر وليد (أب لعدة أبناء)', 'PARENT'],
      [parentUnlinkedAId, 'ولي أمر بدون أبناء مرتبطين', 'PARENT'],
      [parentOrgBId, 'ولي أمر مدرسة ب', 'PARENT'],
    ] as const;

    for (const [id, name, role] of usersToInsert) {
      await pglite.query(
        `INSERT INTO users (id, organization_id, email, full_name, role, is_active, classroom_id)
         VALUES ($1, NULL, $2, $3, $4, TRUE, NULL)`,
        [id, `${id}@example.test`, name, role],
      );
    }

    // 5. Memberships
    const addMembership = async (
      userId: string,
      orgId: string,
      role: 'TEACHER' | 'STUDENT' | 'PARENT',
      studentIdNumber?: string,
    ) => {
      const memId = `m_${userId}`;
      await pglite.query(
        `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, is_default, classroom_id, student_id_number)
         VALUES ($1, $2, $3, $4, 'ACTIVE', TRUE, NULL, $5)`,
        [memId, userId, orgId, role, studentIdNumber ?? null],
      );
      tokens[userId] = makeOrgToken(userId, orgId, role, memId);
    };

    await addMembership(teacherAId, orgAId, 'TEACHER');
    await addMembership(teacherBId, orgBId, 'TEACHER');
    await addMembership(studentChildAId, orgAId, 'STUDENT', 'STU-A-01');
    await addMembership(studentChildBId, orgAId, 'STUDENT', 'STU-A-02');
    await addMembership(studentUnlinkedAId, orgAId, 'STUDENT', 'STU-A-03');
    await addMembership(studentOrgBId, orgBId, 'STUDENT', 'STU-B-01');
    await addMembership(parentSingleAId, orgAId, 'PARENT');
    await addMembership(parentMultiAId, orgAId, 'PARENT');
    await addMembership(parentUnlinkedAId, orgAId, 'PARENT');
    await addMembership(parentOrgBId, orgBId, 'PARENT');

    // 6. Student Records & Active Enrollments
    const enrollStudent = async (studentId: string, orgId: string, classroomId: string, yearId: string, seq: number) => {
      await pglite.query(
        `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, status, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship)
         VALUES ($1, $2, $3, $4, '2011-04-10', 'MALE', '2025-09-01', 'ACTIVE', 'Emergency', '0500000000', 'FATHER')`,
        [`rec_${studentId}`, orgId, studentId, `NAT_${suffix}_${seq}`],
      );
      await pglite.query(
        `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, status)
         VALUES ($1, $2, $3, $4, $5, 'ACTIVE')`,
        [`enr_${studentId}`, orgId, studentId, classroomId, yearId],
      );
    };

    await enrollStudent(studentChildAId, orgAId, classroomA1Id, yearAId, 1);
    await enrollStudent(studentChildBId, orgAId, classroomA1Id, yearAId, 2);
    await enrollStudent(studentUnlinkedAId, orgAId, classroomA1Id, yearAId, 3);
    await enrollStudent(studentOrgBId, orgBId, classroomB1Id, yearBId, 4);

    // 7. Parent-Student Links
    // parentSingleAId -> studentChildAId
    // parentMultiAId -> studentChildAId, studentChildBId
    // parentOrgBId -> studentOrgBId
    await pglite.query(
      `INSERT INTO parent_student_links (id, organization_id, parent_id, student_id, relationship, is_emergency_contact)
       VALUES ($1, $2, $3, $4, 'FATHER', TRUE),
              ($5, $2, $6, $4, 'FATHER', TRUE),
              ($7, $2, $6, $8, 'FATHER', TRUE),
              ($9, $10, $11, $12, 'FATHER', TRUE)`,
      [
        `psl_single_${suffix}`,
        orgAId,
        parentSingleAId,
        studentChildAId,
        `psl_multi_1_${suffix}`,
        parentMultiAId,
        `psl_multi_2_${suffix}`,
        studentChildBId,
        `psl_orgb_${suffix}`,
        orgBId,
        parentOrgBId,
        studentOrgBId,
      ],
    );

    // 8. Courses
    await pglite.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1, $2, $3, $4, $5, $6, 'مقرر الرياضيات المتقدمة'),
              ($7, $8, $9, $10, $11, $12, 'مقرر الفيزياء - مدرسة ب')`,
      [
        courseA1Id,
        orgAId,
        subjectAId,
        termAId,
        teacherAId,
        classroomA1Id,
        courseB1Id,
        orgBId,
        subjectBId,
        termBId,
        teacherBId,
        classroomB1Id,
      ],
    );

    // 9. Assessments & Grades
    await pglite.query(
      `INSERT INTO assessments (id, organization_id, course_id, subject_id, classroom_id, term_id, academic_year_id, title, category, max_score, weight_percentage, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'اختبار الوحدة الأولى', 'QUIZ', 20, 20, 'PUBLISHED', $8)`,
      [assessmentGradedA1Id, orgAId, courseA1Id, subjectAId, classroomA1Id, termAId, yearAId, teacherAId],
    );
    await pglite.query(
      `INSERT INTO assessment_grades (id, organization_id, assessment_id, student_id, score, feedback, graded_by)
       VALUES ($1, $2, $3, $4, 19, 'أداء ممتاز يا سارة في الاختبار', $5),
              ($6, $2, $3, $7, 14, 'جيد يا عمر ولكن راجع المعادلات', $5)`,
      [
        `ag_childa_${suffix}`,
        orgAId,
        assessmentGradedA1Id,
        studentChildAId,
        teacherAId,
        `ag_childb_${suffix}`,
        studentChildBId,
      ],
    );

    // 10. Assignments with past & future due dates
    const pastDue = '2020-01-15T23:59:00.000Z';
    const futureDue = '2099-12-31T23:59:00.000Z';

    await pglite.query(
      `INSERT INTO assignments (id, organization_id, course_id, title, description, max_score, due_date)
       VALUES ($1, $2, $3, 'واجب فائت بدون تسليم', 'وصف', 10, $4),
              ($5, $2, $3, 'واجب مسلّم بعد الموعد وبانتظار التصحيح', 'وصف', 15, $4),
              ($6, $2, $3, 'واجب مسلّم قبل الموعد وبانتظار التصحيح', 'وصف', 15, $7),
              ($8, $2, $3, 'واجب قادم لم يسلّم بعد', 'وصف', 10, $7),
              ($9, $2, $3, 'واجب مصحح بدرجة صفر', 'وصف', 10, $4),
              ($10, $2, $3, 'واجب مصحح مع ملاحظة المعلم', 'وصف', 20, $4)`,
      [
        assignmentMissedPastDueId,
        orgAId,
        courseA1Id,
        pastDue,
        assignmentSubmittedPastDueUngradedId,
        assignmentSubmittedFutureDueUngradedId,
        futureDue,
        assignmentPendingFutureDueUnsubmittedId,
        assignmentGradedZeroScoreId,
        assignmentGradedWithFeedbackId,
      ],
    );

    // Submissions for studentChildAId:
    // - No submission for assignmentMissedPastDueId (past due -> MISSED)
    // - Submission with score=NULL for assignmentSubmittedPastDueUngradedId (past due -> MUST NOT BE MISSED!)
    // - Submission with score=NULL for assignmentSubmittedFutureDueUngradedId (future due -> SUBMITTED / pending grading)
    // - No submission for assignmentPendingFutureDueUnsubmittedId (future due -> PENDING)
    // - Submission with score=0 for assignmentGradedZeroScoreId (GRADED, score=0)
    // - Submission with score=18 and teacher_feedback for assignmentGradedWithFeedbackId (GRADED, score=18)
    await pglite.query(
      `INSERT INTO submissions (id, organization_id, assignment_id, student_id, submission_text, score, teacher_feedback, submitted_at, graded_at)
       VALUES ($1, $2, $3, $4, 'حل الواجب المسلّم رغم انتهاء الوقت', NULL, NULL, '2020-01-14T10:00:00.000Z', NULL),
              ($5, $2, $6, $4, 'حل الواجب المبكر', NULL, NULL, '2026-10-01T10:00:00.000Z', NULL),
              ($7, $2, $8, $4, 'إجابة غير صحيحة', 0, 'الإجابة فارغة وتحتاج إعادة مراجعة', '2020-01-10T10:00:00.000Z', '2020-01-12T10:00:00.000Z'),
              ($9, $2, $10, $4, 'حل متكامل للواجب', 18, 'إجابة نموذجية ومرتبة في الواجب', '2020-01-10T10:00:00.000Z', '2020-01-12T10:00:00.000Z')`,
      [
        `sub_past_ungraded_${suffix}`,
        orgAId,
        assignmentSubmittedPastDueUngradedId,
        studentChildAId,
        `sub_future_ungraded_${suffix}`,
        assignmentSubmittedFutureDueUngradedId,
        `sub_zero_${suffix}`,
        assignmentGradedZeroScoreId,
        `sub_fb_${suffix}`,
        assignmentGradedWithFeedbackId,
      ],
    );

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
    if (pglite) await pglite.close();
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('Scenarios A & J: STUDENT sees only their own grades and gets 403 FORBIDDEN when requesting another student performance', async () => {
    // Scenario A: student reads own grades
    const ownRes = await apiRequest('GET', '/gradebook/my-grades', tokens[studentChildAId]);
    assert.equal(ownRes.status, 200, JSON.stringify(ownRes.body));
    assert.equal(ownRes.body.data.studentId, studentChildAId);
    assert.equal(ownRes.body.data.courses.length, 1);

    // Scenario J: student cannot read another student's performance
    const peerPerfRes = await apiRequest(
      'GET',
      `/gradebook/student/${studentChildBId}/performance`,
      tokens[studentChildAId],
    );
    assert.equal(peerPerfRes.status, 403);
    assert.equal(peerPerfRes.body.error, 'FORBIDDEN');

    // Scenario J: student passing ?studentId=otherStudent to /my-grades still only gets own grades
    const queryOverrideRes = await apiRequest(
      'GET',
      `/gradebook/my-grades?studentId=${studentChildBId}`,
      tokens[studentChildAId],
    );
    assert.equal(queryOverrideRes.status, 200);
    assert.equal(queryOverrideRes.body.data.studentId, studentChildAId);
  });

  it('Scenarios F, G, H: Submission status accuracy (MISSED vs SUBMITTED pending grading vs GRADED with score=0)', async () => {
    const res = await apiRequest('GET', '/gradebook/my-grades', tokens[studentChildAId]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const coursePerf = res.body.data.courses.find((c: any) => c.courseId === courseA1Id);
    assert.ok(coursePerf, 'Course A1 must be present in student performance');

    const byId = new Map<string, any>(coursePerf.assessments.map((item: any) => [item.assessmentId, item]));

    // Case A: No submission + future due_date -> PENDING
    const pendingFuture = byId.get(assignmentPendingFutureDueUnsubmittedId);
    assert.ok(pendingFuture);
    assert.equal(pendingFuture.status, 'PENDING');
    assert.equal(pendingFuture.isAssignment, true);

    // Case B (Scenario F): No submission + past due_date -> MISSED
    const missedPast = byId.get(assignmentMissedPastDueId);
    assert.ok(missedPast);
    assert.equal(missedPast.status, 'MISSED');
    assert.equal(missedPast.isAssignment, true);

    // Case C (Scenario G): Submission exists + score IS NULL -> NEVER MISSED (even when due_date has passed!)
    const subPastUngraded = byId.get(assignmentSubmittedPastDueUngradedId);
    assert.ok(subPastUngraded);
    assert.notEqual(subPastUngraded.status, 'MISSED', 'Submitted assignment after due_date must NEVER be MISSED');
    assert.equal(subPastUngraded.status, 'SUBMITTED');
    assert.equal(subPastUngraded.isAssignment, true);

    const subFutureUngraded = byId.get(assignmentSubmittedFutureDueUngradedId);
    assert.ok(subFutureUngraded);
    assert.equal(subFutureUngraded.status, 'SUBMITTED');
    assert.equal(subFutureUngraded.isAssignment, true);

    // Case D (Scenario H): Submission exists + score = 0 -> GRADED with numeric score 0
    const gradedZero = byId.get(assignmentGradedZeroScoreId);
    assert.ok(gradedZero);
    assert.equal(gradedZero.status, 'GRADED');
    assert.equal(gradedZero.score, 0);
    assert.equal(gradedZero.percentage, 0);
    assert.equal(gradedZero.feedback, 'الإجابة فارغة وتحتاج إعادة مراجعة');
    assert.equal(gradedZero.isAssignment, true);

    // Regular graded assessment has isAssignment = false and feedback
    const gradedQuiz = byId.get(assessmentGradedA1Id);
    assert.ok(gradedQuiz);
    assert.equal(gradedQuiz.status, 'GRADED');
    assert.equal(gradedQuiz.score, 19);
    assert.equal(gradedQuiz.feedback, 'أداء ممتاز يا سارة في الاختبار');
    assert.equal(gradedQuiz.isAssignment, false);
  });

  it('Scenario B: PARENT linked to 1 child opens Gradebook and sees child grades without STUDENT_NOT_FOUND from parent.id', async (t) => {
    // Backend /gradebook/my-grades without studentId as 1-child parent must NOT fail with STUDENT_NOT_FOUND
    const backendMyGrades = await apiRequest('GET', '/gradebook/my-grades', tokens[parentSingleAId]);
    assert.equal(backendMyGrades.status, 200, JSON.stringify(backendMyGrades.body));
    assert.equal(backendMyGrades.body.data.studentId, studentChildAId);

    // Frontend GradebookPage as PARENT linked to 1 child
    const getMyGradesCalls: Array<string | undefined> = [];
    const page = await mountGradebookPage(
      { id: parentSingleAId, role: 'PARENT', organizationId: orgAId },
      {
        getParentStudentLinks: async () => {
          const r = await apiRequest('GET', '/academic/parent-links', tokens[parentSingleAId]);
          return r.body;
        },
        getMyGrades: async (studentId?: string) => {
          getMyGradesCalls.push(studentId);
          assert.ok(studentId, 'Parent GradebookPage must pass selected child studentId to getMyGrades');
          assert.notEqual(studentId, parentSingleAId, 'Parent GradebookPage must NEVER pass parent.id as studentId');
          const r = await apiRequest('GET', `/gradebook/my-grades?studentId=${encodeURIComponent(studentId)}`, tokens[parentSingleAId]);
          if (r.status >= 400) throw new Error(r.body.message || r.body.error);
          return r.body;
        },
      },
    );
    t.after(page.dispose);

    assert.deepEqual(getMyGradesCalls, [studentChildAId]);
    const markup = page.html();
    assert.match(markup, /مقرر الرياضيات المتقدمة/);
    assert.match(markup, /الطالب سارة بنت وليد/);
  });

  it('Scenario C: PARENT linked to 2 children sees Child Selector and switching child loads only the selected child grades', async (t) => {
    const getMyGradesCalls: Array<string | undefined> = [];
    const page = await mountGradebookPage(
      { id: parentMultiAId, role: 'PARENT', organizationId: orgAId },
      {
        getParentStudentLinks: async () => {
          const r = await apiRequest('GET', '/academic/parent-links', tokens[parentMultiAId]);
          return r.body;
        },
        getMyGrades: async (studentId?: string) => {
          getMyGradesCalls.push(studentId);
          assert.ok(studentId, 'Parent GradebookPage must pass child studentId');
          assert.notEqual(studentId, parentMultiAId, 'Must never use parent.id as studentId');
          const r = await apiRequest('GET', `/gradebook/my-grades?studentId=${encodeURIComponent(studentId)}`, tokens[parentMultiAId]);
          if (r.status >= 400) throw new Error(r.body.message || r.body.error);
          return r.body;
        },
      },
    );
    t.after(page.dispose);

    // Initially auto-selects first linked child (Child A)
    assert.equal(getMyGradesCalls[0], studentChildAId);
    assert.match(page.html(), /أداء ممتاز يا سارة في الاختبار/);
    assert.doesNotMatch(page.html(), /جيد يا عمر ولكن راجع المعادلات/);

    // Child Selector must be visible for multi-child parent
    const childSelect = page
      .controls()
      .find((node) => node.type === 'select' && node.props.value === studentChildAId);
    assert.ok(childSelect, 'Child selector <select> must be rendered when parent has >1 linked children');

    // Switch to Child B
    await childSelect.props.onChange({ target: { value: studentChildBId } });
    await page.flush();

    assert.equal(getMyGradesCalls.at(-1), studentChildBId);
    const markupAfterSwitch = page.html();
    assert.match(markupAfterSwitch, /جيد يا عمر ولكن راجع المعادلات/);
    assert.doesNotMatch(markupAfterSwitch, /أداء ممتاز يا سارة في الاختبار/, 'Previous child grades must not remain');
  });

  it('Scenario D & Unlinked Parent Empty State: PARENT cannot read unlinked student (403 FORBIDDEN) and unlinked parent sees clear Empty State in UI', async (t) => {
    // Parent linked to Child A tries to read unlinked student in Org A
    const unlinkedPerf = await apiRequest(
      'GET',
      `/gradebook/student/${studentUnlinkedAId}/performance`,
      tokens[parentSingleAId],
    );
    assert.equal(unlinkedPerf.status, 403);
    assert.equal(unlinkedPerf.body.error, 'FORBIDDEN');

    const unlinkedMyGrades = await apiRequest(
      'GET',
      `/gradebook/my-grades?studentId=${studentUnlinkedAId}`,
      tokens[parentSingleAId],
    );
    assert.equal(unlinkedMyGrades.status, 403);
    assert.equal(unlinkedMyGrades.body.error, 'FORBIDDEN');

    // Unlinked parent with 0 children opens GradebookPage -> Empty State without calling getMyGrades
    let myGradesCalled = false;
    const page = await mountGradebookPage(
      { id: parentUnlinkedAId, role: 'PARENT', organizationId: orgAId },
      {
        getParentStudentLinks: async () => {
          const r = await apiRequest('GET', '/academic/parent-links', tokens[parentUnlinkedAId]);
          return r.body;
        },
        getMyGrades: async () => {
          myGradesCalled = true;
          throw new Error('Should not call getMyGrades when parent has 0 linked children');
        },
      },
    );
    t.after(page.dispose);

    assert.equal(myGradesCalled, false, 'getMyGrades must not be called when parent has no linked children');
    assert.ok(!page.controls().some((node) => node.props.role === 'alert'), 'Must not show a technical alert error');
    assert.match(page.html(), /لا يوجد أبناء مرتبطون/);
  });

  it('Scenario E: Cross-Tenant isolation between Org A and Org B for parents and students', async () => {
    // Parent in Org A attempting to read Student in Org B
    const crossPerf = await apiRequest(
      'GET',
      `/gradebook/student/${studentOrgBId}/performance`,
      tokens[parentSingleAId],
    );
    assert.equal(crossPerf.status, 403);

    const crossMyGrades = await apiRequest(
      'GET',
      `/gradebook/my-grades?studentId=${studentOrgBId}`,
      tokens[parentSingleAId],
    );
    assert.equal(crossMyGrades.status, 403);

    // Parent in Org B attempting to read Student in Org A
    const reverseCross = await apiRequest(
      'GET',
      `/gradebook/student/${studentChildAId}/performance`,
      tokens[parentOrgBId],
    );
    assert.equal(reverseCross.status, 403);

    // parent-links in Org A never leaks Org B links
    const linksA = await apiRequest('GET', '/academic/parent-links', tokens[parentMultiAId]);
    assert.equal(linksA.status, 200);
    assert.ok(linksA.body.data.every((l: any) => l.organizationId === orgAId));
  });

  it('Scenario I: Student/Parent UI renders teacher feedback, MISSED ("لم يُسلّم"), SUBMITTED ("تم التسليم — قيد التصحيح"), score 0, and Assignment ("واجب") badge in both Student/Parent & Teacher Matrix views', async (t) => {
    const studentPage = await mountGradebookPage(
      { id: studentChildAId, role: 'STUDENT', organizationId: orgAId },
      {
        getMyGrades: async () => {
          const r = await apiRequest('GET', '/gradebook/my-grades', tokens[studentChildAId]);
          return r.body;
        },
      },
    );
    t.after(studentPage.dispose);

    const studentHtml = studentPage.html();
    // 1. Teacher feedback on assessment & assignments is displayed
    assert.match(studentHtml, /أداء ممتاز يا سارة في الاختبار/);
    assert.match(studentHtml, /إجابة نموذجية ومرتبة في الواجب/);
    assert.match(studentHtml, /الإجابة فارغة وتحتاج إعادة مراجعة/);

    // 2. MISSED assignment shows "لم يُسلّم"
    assert.match(studentHtml, /لم يُسلّم/);

    // 3. Submitted ungraded assignment shows "تم التسليم — قيد التصحيح"
    assert.match(studentHtml, /تم التسليم — قيد التصحيح/);

    // 4. Score 0 is rendered as "0 / 10"
    assert.match(studentHtml, /0 \/ 10/);

    // 5. Visual distinction between "واجب" and "تقييم"
    assert.match(studentHtml, /واجب/);
    assert.match(studentHtml, /تقييم/);

    // 6. Teacher Matrix view includes "واجب" badge on assignment columns
    const teacherPage = await mountGradebookPage(
      { id: teacherAId, role: 'TEACHER', organizationId: orgAId },
      {
        getCourses: async () => ({
          data: [{ id: courseA1Id, title: 'مقرر الرياضيات المتقدمة', classroomName: '10-A1' }],
        }),
        getCourseGradebook: async (courseId: string) => {
          const r = await apiRequest('GET', `/gradebook?courseId=${encodeURIComponent(courseId)}`, tokens[teacherAId]);
          return r.body;
        },
        getAssessments: async ({ courseId }: { courseId: string }) => {
          const r = await apiRequest(
            'GET',
            `/gradebook/assessments?courseId=${encodeURIComponent(courseId)}`,
            tokens[teacherAId],
          );
          return r.body;
        },
      },
    );
    t.after(teacherPage.dispose);

    const teacherHtml = teacherPage.html();
    assert.match(teacherHtml, /واجب مصحح مع ملاحظة المعلم/);
    // Header must include the "واجب" badge for assignment column in matrix
    const ths = teacherPage.controls().filter((node) => node.type === 'th');
    const assignmentTh = ths.find((th) => renderToStaticMarkup(th).includes('واجب مصحح مع ملاحظة المعلم'));
    assert.ok(assignmentTh, 'Assignment column header must exist in Teacher Matrix');
    assert.match(renderToStaticMarkup(assignmentTh), />واجب</, 'Assignment column header in Teacher Matrix must display "واجب" badge');
  });
});
