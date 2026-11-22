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
import type { Assessment, Course, GradebookMatrix } from '../src/platform/types.ts';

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

const textOf = (node: React.ReactElement): string => renderToStaticMarkup(node);

const sampleCourse = {
  id: 'course-1',
  organizationId: 'org-1',
  classroomId: 'class-1',
  classroomName: '10-A',
  title: 'الرياضيات المتقدمة',
  subject: 'Mathematics',
  teacherId: 'teacher-1',
  teacherName: 'أ. خالد',
};

const sampleAssessment: Assessment = {
  id: 'asg-1',
  organizationId: 'org-1',
  courseId: 'course-1',
  title: 'الاختبار القصير الأول',
  category: 'QUIZ',
  maxScore: 20,
  weightPercentage: 25,
  dueDate: '2026-04-15',
  status: 'PUBLISHED',
  createdAt: '2026-04-01T00:00:00Z',
  updatedAt: '2026-04-01T00:00:00Z',
};

const sampleMatrix: GradebookMatrix = {
  course: sampleCourse as unknown as Course,
  assessments: [
    {
      id: sampleAssessment.id,
      title: sampleAssessment.title,
      category: sampleAssessment.category,
      maxScore: sampleAssessment.maxScore,
      weightPercentage: sampleAssessment.weightPercentage,
      dueDate: sampleAssessment.dueDate,
    },
    {
      id: 'hw-1',
      title: 'واجب المعادلات التربيعية',
      category: 'ASSIGNMENT',
      isAssignment: true,
      maxScore: 10,
      weightPercentage: 10,
      dueDate: '2026-04-16',
    },
  ],
  students: [
    {
      studentId: 'student-1',
      studentName: 'سارة أحمد',
      studentIdNumber: 'S-101',
      scores: {
        'asg-1': { score: 0, maxScore: 20, status: 'GRADED', feedback: 'يرجى مراجعة قوانين الأسس' },
        'hw-1': { score: 9, maxScore: 10, status: 'GRADED', feedback: 'حل ممتاز ومنظم' },
      },
      totalEarned: 9,
      totalMax: 30,
      percentage: 30,
      letterGrade: 'F',
    },
  ],
  classAveragePercentage: 30,
};

async function mountGradebookPage(
  user: { id: string; role: string; organizationId: string; fullName?: string },
  apiOverrides: Record<string, any> = {},
) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let disposed = false;
  let queued: Array<() => void> = [];
  const effectDeps = new Map<number, unknown[] | undefined>();
  const cleanup = new Map<number, () => void>();

  const hooks = {
    useState<T>(initial: T | (() => T)): [T, (next: T | ((previous: T) => T)) => void] {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      return [
        slots[idx] as T,
        (next) => {
          if (disposed) return;
          const resolved = typeof next === 'function' ? (next as (previous: T) => T)(slots[idx] as T) : next;
          if (!Object.is(slots[idx], resolved)) {
            slots[idx] = resolved;
            dirty = true;
          }
        },
      ];
    },
    useRef<T>(initial: T) {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = { current: initial };
      return slots[idx] as { current: T };
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      const idx = cursor++;
      const previous = effectDeps.get(idx);
      const changed =
        !effectDeps.has(idx) ||
        !deps ||
        !previous ||
        deps.length !== previous.length ||
        deps.some((item, pos) => !Object.is(item, previous[pos]));
      effectDeps.set(idx, deps);
      if (changed) {
        queued.push(() => {
          cleanup.get(idx)?.();
          const close = effect();
          if (typeof close === 'function') cleanup.set(idx, close);
          else cleanup.delete(idx);
        });
      }
    },
  };

  const api = {
    getCourses: async () => ({ data: [sampleCourse] }),
    getCourseGradebook: async () => ({ data: sampleMatrix }),
    getAssessments: async () => ({ data: [sampleAssessment] }),
    getAssessmentGrades: async () => ({
      data: {
        assessment: sampleAssessment,
        roster: [
          {
            studentId: 'student-1',
            studentName: 'سارة أحمد',
            studentIdNumber: 'S-101',
            score: 0,
            feedback: 'يرجى مراجعة قوانين الأسس',
          },
        ],
      },
    }),
    createAssessment: async () => ({ data: sampleAssessment }),
    updateAssessment: async (_id: string, patch: Partial<Assessment>) => ({
      data: { ...sampleAssessment, ...patch },
    }),
    deleteAssessment: async () => ({ data: { deleted: true } }),
    recordAssessmentGradesBatch: async () => ({ data: { updatedCount: 1 } }),
    exportGradebookCsv: async () => ({ csv: '', fileName: 'gradebook.csv' }),
    getMyGrades: async () => ({
      data: {
        studentId: 'student-1',
        studentName: 'سارة أحمد',
        overallGpaPercent: 30,
        letterGrade: 'F',
        courses: [
          {
            courseId: 'course-1',
            courseTitle: 'الرياضيات المتقدمة',
            teacherName: 'أ. خالد',
            earnedPoints: 9,
            maxPossiblePoints: 30,
            percentage: 30,
            letterGrade: 'F',
            assessments: [
              {
                assessmentId: 'asg-1',
                title: 'الاختبار القصير الأول',
                category: 'QUIZ',
                isAssignment: false,
                score: 0,
                maxScore: 20,
                status: 'GRADED',
                feedback: 'يرجى مراجعة قوانين الأسس',
              },
              {
                assessmentId: 'hw-1',
                title: 'واجب المعادلات التربيعية',
                category: 'ASSIGNMENT',
                isAssignment: true,
                maxScore: 10,
                status: 'SUBMITTED',
                feedback: 'تم استلام الملف وسيتم تصحيحه قريبًا',
              },
              {
                assessmentId: 'hw-2',
                title: 'واجب المتباينات',
                category: 'ASSIGNMENT',
                isAssignment: true,
                maxScore: 10,
                status: 'MISSED',
              },
            ],
          },
        ],
      },
    }),
    getParentStudentLinks: async () => ({
      data: [
        {
          id: 'link-1',
          organizationId: 'org-1',
          parentId: 'parent-1',
          studentId: 'student-1',
          studentName: 'سارة أحمد',
          relationship: 'GUARDIAN',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    }),
    ...apiOverrides,
  };

  const auth = {
    user: {
      id: user.id,
      email: `${user.id}@example.test`,
      fullName: user.fullName || user.id,
      role: user.role,
      organizationId: user.organizationId,
    },
    activeContext: {
      organizationId: user.organizationId,
      role: user.role,
    },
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
        name: 'gradebook-completion-ui-boundary',
        setup(builder) {
          builder.onResolve({ filter: /^gradebook-completion-boundary$/ }, () => ({
            path: 'gradebook-completion-boundary',
            external: true,
          }));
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
                ? "export const usePlatformAuth = () => require('gradebook-completion-boundary').auth;"
                : args.path === 'api'
                  ? "export const platformApi = require('gradebook-completion-boundary').api;"
                  : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('gradebook-completion-boundary').hooks;",
          }));
        },
      },
    ],
  });

  const mod = { exports: {} as { GradebookPage: () => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => (name === 'gradebook-completion-boundary' ? { api, hooks, auth } : nativeRequire(name)),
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
  const button = (label: string) =>
    controls().find((node) => node.type === 'button' && textOf(node).includes(label));
  const flush = async (turns = 16) => {
    for (let turn = 0; turn < turns; turn++) {
      render();
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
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
  return { api, auth, render, controls, button, html, flush, dispose };
}

describe('Complete Gradebook & Assessment Management — Regression Suite (UI + PostgreSQL Backend)', () => {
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
  let subjectA1Id: string;
  let subjectA2Id: string;
  let subjectB1Id: string;
  let courseA1Id: string;
  let courseA2Id: string;
  let courseB1Id: string;

  let adminAId: string;
  let teacherA1Id: string;
  let teacherA2Id: string;
  let studentA1Id: string;
  let parentA1Id: string;
  let adminBId: string;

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
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_gb_cmp';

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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_gradebook_completion';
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
    subjectA1Id = `subj_a1_${suffix}`;
    subjectA2Id = `subj_a2_${suffix}`;
    subjectB1Id = `subj_b1_${suffix}`;
    courseA1Id = `course_a1_${suffix}`;
    courseA2Id = `course_a2_${suffix}`;
    courseB1Id = `course_b1_${suffix}`;

    adminAId = `usr_adm_a_${suffix}`;
    teacherA1Id = `usr_t1_a_${suffix}`;
    teacherA2Id = `usr_t2_a_${suffix}`;
    studentA1Id = `usr_stu_a_${suffix}`;
    parentA1Id = `usr_par_a_${suffix}`;
    adminBId = `usr_adm_b_${suffix}`;

    await pglite.query(
      `INSERT INTO organizations (id, slug, name, is_active)
       VALUES ($1, $2, 'مدرسة الارتقاء أ', TRUE), ($3, $4, 'مدرسة الارتقاء ب', TRUE)`,
      [orgAId, `org-a-${suffix}`, orgBId, `org-b-${suffix}`],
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
       VALUES ($1, $2, 'الرياضيات المتقدمة', $3),
              ($4, $2, 'العلوم العامة', $5),
              ($6, $7, 'الفيزياء', $8)`,
      [
        subjectA1Id,
        orgAId,
        `MATH-${suffix}`,
        subjectA2Id,
        `SCI-${suffix}`,
        subjectB1Id,
        orgBId,
        `PHYS-${suffix}`,
      ],
    );

    const usersToInsert = [
      [adminAId, 'مدير مدرسة أ', 'ORG_ADMIN'],
      [teacherA1Id, 'معلم الرياضيات', 'TEACHER'],
      [teacherA2Id, 'معلم العلوم', 'TEACHER'],
      [studentA1Id, 'الطالبة سارة', 'STUDENT'],
      [parentA1Id, 'ولي أمر سارة', 'PARENT'],
      [adminBId, 'مدير مدرسة ب', 'ORG_ADMIN'],
    ] as const;

    for (const [id, name, role] of usersToInsert) {
      await pglite.query(
        `INSERT INTO users (id, organization_id, email, full_name, role, is_active, classroom_id)
         VALUES ($1, NULL, $2, $3, $4, TRUE, NULL)`,
        [id, `${id}@example.test`, name, role],
      );
    }

    const addMembership = async (
      userId: string,
      orgId: string,
      role: 'TEACHER' | 'STUDENT' | 'PARENT' | 'ORG_ADMIN',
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

    await addMembership(adminAId, orgAId, 'ORG_ADMIN');
    await addMembership(teacherA1Id, orgAId, 'TEACHER');
    await addMembership(teacherA2Id, orgAId, 'TEACHER');
    await addMembership(studentA1Id, orgAId, 'STUDENT', 'STU-A-101');
    await addMembership(parentA1Id, orgAId, 'PARENT');
    await addMembership(adminBId, orgBId, 'ORG_ADMIN');

    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, status, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship)
       VALUES ($1, $2, $3, $4, '2011-04-10', 'FEMALE', '2025-09-01', 'ACTIVE', 'Emergency', '0500000000', 'FATHER')`,
      [`rec_${studentA1Id}`, orgAId, studentA1Id, `NAT_${suffix}_1`],
    );
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, status)
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE')`,
      [`enr_${studentA1Id}`, orgAId, studentA1Id, classroomA1Id, yearAId],
    );

    await pglite.query(
      `INSERT INTO parent_student_links (id, organization_id, parent_id, student_id, relationship, is_emergency_contact)
       VALUES ($1, $2, $3, $4, 'FATHER', TRUE)`,
      [`psl_${suffix}`, orgAId, parentA1Id, studentA1Id],
    );

    await pglite.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1, $2, $3, $4, $5, $6, 'مقرر الرياضيات المتقدمة'),
              ($7, $2, $8, $4, $9, $6, 'مقرر العلوم العامة'),
              ($10, $11, $12, $13, $14, $15, 'مقرر الفيزياء - ب')`,
      [
        courseA1Id,
        orgAId,
        subjectA1Id,
        termAId,
        teacherA1Id,
        classroomA1Id,
        courseA2Id,
        subjectA2Id,
        teacherA2Id,
        courseB1Id,
        orgBId,
        subjectB1Id,
        termBId,
        adminBId,
        classroomB1Id,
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

  it('UI: Authorized teacher edits an assessment and Gradebook matrix + assessments list refresh immediately', async () => {
    let currentAssessment = { ...sampleAssessment };
    let matrixLoads = 0;
    let assessmentLoads = 0;
    const updateCalls: Array<{ id: string; patch: Record<string, unknown> }> = [];

    const page = await mountGradebookPage(
      { id: 'teacher-1', role: 'TEACHER', organizationId: 'org-1' },
      {
        getCourseGradebook: async () => {
          matrixLoads++;
          return { data: { ...sampleMatrix, assessments: [currentAssessment] } };
        },
        getAssessments: async () => {
          assessmentLoads++;
          return { data: [currentAssessment] };
        },
        updateAssessment: async (id: string, patch: Partial<Assessment>) => {
          updateCalls.push({ id, patch: patch as Record<string, unknown> });
          currentAssessment = { ...currentAssessment, ...patch };
          return { data: currentAssessment };
        },
      },
    );

    try {
      assert.equal(matrixLoads, 1);
      assert.equal(assessmentLoads, 1);

      const editBtn = page.button('تعديل التقييم');
      assert.ok(editBtn, 'Edit button should be visible for authorized teacher');
      editBtn.props.onClick();
      await page.flush();

      assert.match(page.html(), /تعديل بيانات التقييم/);

      const titleInput = page
        .controls()
        .find((node) => node.type === 'input' && node.props.value === 'الاختبار القصير الأول');
      assert.ok(titleInput, 'Edit modal should prefill current assessment title');
      titleInput.props.onChange({ target: { value: 'الاختبار القصير الأول — محدث' } });
      await page.flush();

      const form = page.controls().find((node) => node.type === 'form');
      assert.ok(form, 'Edit modal form should exist');
      await form.props.onSubmit({ preventDefault() {} });
      await page.flush();

      assert.equal(updateCalls.length, 1);
      assert.equal(updateCalls[0].id, 'asg-1');
      assert.equal(updateCalls[0].patch.title, 'الاختبار القصير الأول — محدث');
      assert.equal(matrixLoads, 2);
      assert.equal(assessmentLoads, 2);
      assert.match(page.html(), /الاختبار القصير الأول — محدث/);
      assert.doesNotMatch(page.html(), /تعديل بيانات التقييم/);
    } finally {
      page.dispose();
    }
  });

  it('UI: Edit rejection displays real Backend error message and keeps Edit modal open', async () => {
    const page = await mountGradebookPage(
      { id: 'teacher-1', role: 'TEACHER', organizationId: 'org-1' },
      {
        updateAssessment: async () => {
          throw new Error('لا يمكن حذف التقييم أو تغيير نطاقه أو درجته القصوى بعد رصد درجاته.');
        },
      },
    );

    try {
      page.button('تعديل التقييم')!.props.onClick();
      await page.flush();

      const maxScoreInput = page
        .controls()
        .find((node) => node.type === 'input' && node.props.type === 'number' && node.props.value === 20);
      assert.ok(maxScoreInput);
      maxScoreInput.props.onChange({ target: { value: '30' } });
      await page.flush();

      const form = page.controls().find((node) => node.type === 'form');
      await form!.props.onSubmit({ preventDefault() {} });
      await page.flush();

      assert.match(page.html(), /لا يمكن حذف التقييم أو تغيير نطاقه أو درجته القصوى بعد رصد درجاته/);
      assert.match(page.html(), /تعديل بيانات التقييم/);
    } finally {
      page.dispose();
    }
  });

  it('UI: Delete Assessment requires confirmation before calling backend DELETE and refreshes on confirm', async () => {
    let currentAssessments = [{ ...sampleAssessment }];
    const deleteCalls: string[] = [];
    let matrixLoads = 0;
    let assessmentLoads = 0;

    const page = await mountGradebookPage(
      { id: 'teacher-1', role: 'TEACHER', organizationId: 'org-1' },
      {
        getCourseGradebook: async () => {
          matrixLoads++;
          return { data: { ...sampleMatrix, assessments: currentAssessments } };
        },
        getAssessments: async () => {
          assessmentLoads++;
          return { data: currentAssessments };
        },
        deleteAssessment: async (id: string) => {
          deleteCalls.push(id);
          currentAssessments = currentAssessments.filter((a) => a.id !== id);
          return { data: { deleted: true } };
        },
      },
    );

    try {
      const deleteBtn = page.button('حذف التقييم');
      assert.ok(deleteBtn, 'Delete button should be visible for authorized teacher');
      deleteBtn.props.onClick();
      await page.flush();

      assert.equal(deleteCalls.length, 0, 'DELETE must not be called before confirmation');
      assert.match(page.html(), /تأكيد حذف التقييم/);
      assert.match(page.html(), /الاختبار القصير الأول/);

      // Cancel confirmation -> does not call DELETE
      const cancelBtn = page
        .controls()
        .find((node) => node.type === 'button' && node.props.children === 'إلغاء');
      assert.ok(cancelBtn);
      cancelBtn.props.onClick();
      await page.flush();
      assert.equal(deleteCalls.length, 0);
      assert.doesNotMatch(page.html(), /تأكيد حذف التقييم/);

      // Reopen and confirm deletion
      page.button('حذف التقييم')!.props.onClick();
      await page.flush();

      const confirmBtn = page.button('تأكيد الحذف');
      assert.ok(confirmBtn);
      await confirmBtn.props.onClick();
      await page.flush();

      assert.deepEqual(deleteCalls, ['asg-1']);
      assert.equal(matrixLoads, 2);
      assert.equal(assessmentLoads, 2);
      assert.doesNotMatch(page.html(), /تأكيد حذف التقييم/);
    } finally {
      page.dispose();
    }
  });

  it('UI: Delete Assessment with recorded grades displays real backend rejection error', async () => {
    const page = await mountGradebookPage(
      { id: 'teacher-1', role: 'TEACHER', organizationId: 'org-1' },
      {
        deleteAssessment: async () => {
          throw new Error('لا يمكن حذف التقييم أو تغيير نطاقه أو درجته القصوى بعد رصد درجاته.');
        },
      },
    );

    try {
      page.button('حذف التقييم')!.props.onClick();
      await page.flush();

      await page.button('تأكيد الحذف')!.props.onClick();
      await page.flush();

      assert.match(page.html(), /لا يمكن حذف التقييم أو تغيير نطاقه أو درجته القصوى بعد رصد درجاته/);
      assert.match(page.html(), /تأكيد حذف التقييم/);
    } finally {
      page.dispose();
    }
  });

  it('UI: STUDENT and PARENT do not see management tools and see clear status, feedback, score=0, and Total Points note', async () => {
    for (const role of ['STUDENT', 'PARENT'] as const) {
      const page = await mountGradebookPage({
        id: role === 'STUDENT' ? 'student-1' : 'parent-1',
        role,
        organizationId: 'org-1',
      });

      try {
        const html = page.html();

        assert.equal(page.button('إضافة تقييم / اختبار'), undefined);
        assert.equal(page.button('تعديل التقييم'), undefined);
        assert.equal(page.button('حذف التقييم'), undefined);

        assert.match(html, />تقييم</);
        assert.match(html, />واجب</);

        assert.match(html, /تم التصحيح/);
        assert.match(html, /تم التسليم — قيد التصحيح/);
        assert.match(html, /لم يُسلّم/);

        assert.match(html, /0 \/ 20/);
        assert.match(html, /ملاحظات المعلم:/);
        assert.match(html, /يرجى مراجعة قوانين الأسس/);

        assert.match(html, /يُحسب المعدل من مجموع النقاط المكتسبة مقسومًا على مجموع الدرجات العظمى/);
        assert.doesNotMatch(html, /الوزن:/);
      } finally {
        page.dispose();
      }
    }
  });

  it('UI: Teacher matrix view distinguishes تقييم vs واجب, displays score=0 and teacher feedback, and clarifies Total Points', async () => {
    const page = await mountGradebookPage({
      id: 'teacher-1',
      role: 'TEACHER',
      organizationId: 'org-1',
    });

    try {
      const html = page.html();
      assert.match(html, />تقييم</);
      assert.match(html, />واجب</);
      assert.match(html, />0<\/span>/);
      assert.match(html, /يرجى مراجعة قوانين الأسس/);
      assert.match(html, /يُحسب المعدل من مجموع النقاط المكتسبة مقسومًا على مجموع الدرجات العظمى/);
      assert.doesNotMatch(html, /الوزن:/);
    } finally {
      page.dispose();
    }
  });

  it('Backend PostgreSQL: Edit, Delete, Teacher Scope, Student/Parent RBAC, Cross-Tenant, Grades Protection & Score=0', async () => {
    // 1. Authorized teacher creates an assessment on courseA1
    const createdRes = await apiRequest('POST', '/gradebook/assessments', tokens[teacherA1Id], {
      courseId: courseA1Id,
      title: 'اختبار الوحدة الأولى',
      category: 'QUIZ',
      maxScore: 20,
      weightPercentage: 15,
      dueDate: '2026-10-15',
      status: 'DRAFT',
    });
    assert.equal(createdRes.status, 201, JSON.stringify(createdRes.body));
    const assessmentId = createdRes.body.data.id as string;
    assert.ok(assessmentId);

    // 2. Teacher edits their assessment (title, maxScore, status -> PUBLISHED)
    const editRes = await apiRequest('PATCH', `/gradebook/assessments/${assessmentId}`, tokens[teacherA1Id], {
      title: 'اختبار الوحدة الأولى (محدث)',
      maxScore: 25,
      status: 'PUBLISHED',
    });
    assert.equal(editRes.status, 200, JSON.stringify(editRes.body));
    assert.equal(editRes.body.data.title, 'اختبار الوحدة الأولى (محدث)');
    assert.equal(editRes.body.data.maxScore, 25);
    assert.equal(editRes.body.data.status, 'PUBLISHED');

    // 3. Another teacher (teacherA2, not assigned to courseA1) CANNOT edit or delete this assessment
    const outOfScopeEdit = await apiRequest('PATCH', `/gradebook/assessments/${assessmentId}`, tokens[teacherA2Id], {
      title: 'تعديل غير مصرح',
    });
    assert.equal(outOfScopeEdit.status, 403);
    assert.equal(outOfScopeEdit.body.error, 'FORBIDDEN');

    const outOfScopeDelete = await apiRequest('DELETE', `/gradebook/assessments/${assessmentId}`, tokens[teacherA2Id]);
    assert.equal(outOfScopeDelete.status, 403);
    assert.equal(outOfScopeDelete.body.error, 'FORBIDDEN');

    // 4. STUDENT and PARENT cannot edit or delete assessments
    for (const forbiddenToken of [tokens[studentA1Id], tokens[parentA1Id]]) {
      const patchAttempt = await apiRequest('PATCH', `/gradebook/assessments/${assessmentId}`, forbiddenToken, {
        title: 'محاولة طالب أو ولي أمر',
      });
      assert.equal(patchAttempt.status, 403);

      const deleteAttempt = await apiRequest('DELETE', `/gradebook/assessments/${assessmentId}`, forbiddenToken);
      assert.equal(deleteAttempt.status, 403);
    }

    // 5. Cross-tenant admin (adminB) cannot edit or delete orgA assessment
    const crossTenantEdit = await apiRequest('PATCH', `/gradebook/assessments/${assessmentId}`, tokens[adminBId], {
      title: 'تعديل من مؤسسة أخرى',
    });
    assert.equal(crossTenantEdit.status, 404);

    const crossTenantDelete = await apiRequest('DELETE', `/gradebook/assessments/${assessmentId}`, tokens[adminBId]);
    assert.equal(crossTenantDelete.status, 404);

    // 6. Record score = 0 for studentA1 and verify score = 0 is treated as a real GRADED score
    const gradeZeroRes = await apiRequest(
      'POST',
      `/gradebook/assessments/${assessmentId}/grades`,
      tokens[teacherA1Id],
      {
        grades: [{ studentId: studentA1Id, score: 0, feedback: 'درجة صفرية حقيقية' }],
      },
    );
    assert.equal(gradeZeroRes.status, 200, JSON.stringify(gradeZeroRes.body));
    const savedGradesCount = Array.isArray(gradeZeroRes.body.data)
      ? gradeZeroRes.body.data.length
      : gradeZeroRes.body.data.updatedCount;
    assert.equal(savedGradesCount, 1);

    const studentGradesRes = await apiRequest('GET', '/gradebook/my-grades', tokens[studentA1Id]);
    assert.equal(studentGradesRes.status, 200);
    const coursePerf = studentGradesRes.body.data.courses.find((c: any) => c.courseId === courseA1Id);
    assert.ok(coursePerf);
    const gradedItem = coursePerf.assessments.find((a: any) => a.assessmentId === assessmentId);
    assert.ok(gradedItem);
    assert.equal(gradedItem.status, 'GRADED');
    assert.equal(gradedItem.score, 0);
    assert.equal(gradedItem.feedback, 'درجة صفرية حقيقية');

    // 7. Editing maxScore on an assessment that has grades (even score=0) is rejected with 409 ASSESSMENT_HAS_GRADES
    const changeMaxScoreWithGrades = await apiRequest(
      'PATCH',
      `/gradebook/assessments/${assessmentId}`,
      tokens[teacherA1Id],
      { maxScore: 50 },
    );
    assert.equal(changeMaxScoreWithGrades.status, 409);
    assert.equal(changeMaxScoreWithGrades.body.error, 'ASSESSMENT_HAS_GRADES');

    // 8. Deleting an assessment that has recorded grades (even score=0) is rejected with 409 ASSESSMENT_HAS_GRADES
    const deleteWithGrades = await apiRequest('DELETE', `/gradebook/assessments/${assessmentId}`, tokens[teacherA1Id]);
    assert.equal(deleteWithGrades.status, 409);
    assert.equal(deleteWithGrades.body.error, 'ASSESSMENT_HAS_GRADES');

    // 9. Creating an ungraded assessment and deleting it succeeds
    const ungradedCreate = await apiRequest('POST', '/gradebook/assessments', tokens[teacherA1Id], {
      courseId: courseA1Id,
      title: 'تقييم تجريبي للحذف',
      category: 'HOMEWORK',
      maxScore: 10,
      status: 'DRAFT',
    });
    assert.equal(ungradedCreate.status, 201);
    const deletableId = ungradedCreate.body.data.id as string;

    const deleteSuccess = await apiRequest('DELETE', `/gradebook/assessments/${deletableId}`, tokens[teacherA1Id]);
    assert.equal(deleteSuccess.status, 200);
    assert.equal(deleteSuccess.body.success, true);

    const listAfterDelete = await apiRequest(
      'GET',
      `/gradebook/assessments?courseId=${courseA1Id}`,
      tokens[teacherA1Id],
    );
    assert.equal(listAfterDelete.status, 200);
    assert.equal(
      listAfterDelete.body.data.some((a: any) => a.id === deletableId),
      false,
      'Deleted assessment must no longer appear in course assessments',
    );
  });
});
