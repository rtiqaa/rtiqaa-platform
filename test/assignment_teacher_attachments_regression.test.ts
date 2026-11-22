import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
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
import { resetStorageServiceForTesting } from '../server/platform/storage/service.ts';
import type { User } from '../server/platform/types.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET', 'STORAGE_PROVIDER'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

const fixtureCourseA = { id: 'course-a', title: 'الفيزياء المتقدمة' };
const fixtureCourseB = { id: 'course-b', title: 'الكيمياء العضوية' };
const fixtureAssignmentA = {
  id: 'assignment-a',
  courseId: 'course-a',
  title: 'Assignment A',
  description: 'List A',
  maxScore: 20,
  dueDate: '2027-01-01',
};

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap((child) => {
    if (!React.isValidElement<any>(child)) return [];
    const element = child as React.ReactElement<any>;
    if (typeof element.type === 'function' && element.type.name === 'Modal' && !element.props.isOpen) return [];
    return [element, ...elements(element.props.children)];
  });
}

async function createAssignmentsPageHost(role: 'TEACHER' | 'STUDENT' = 'TEACHER') {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  let disposed = false;
  const cleanup = new Map<number, () => void>();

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

  let assignmentsList = [fixtureAssignmentA];
  const api: any = {
    getCourses: async () => ({ data: [fixtureCourseA, fixtureCourseB] }),
    getAssignments: async () => ({ data: assignmentsList }),
    getAssignmentById: async (id: string) => {
      const found = assignmentsList.find((item) => item.id === id) || fixtureAssignmentA;
      return { data: { ...found, submissions: [] } };
    },
    createAssignment: async (payload: any) => {
      const created = {
        id: 'asg_created_real_001',
        courseId: payload.courseId,
        title: payload.title,
        description: payload.description || '',
        maxScore: payload.maxScore,
        dueDate: payload.dueDate,
      };
      assignmentsList = [created, ...assignmentsList];
      return { data: created };
    },
    uploadFileToStorage: async (params: any) => ({
      id: `storage_for_${params.resourceId}`,
      organizationId: 'org_1',
      objectKey: `org_1/${params.resourceType}/${params.resourceId}/${params.file?.name || 'file.pdf'}`,
      originalName: params.file?.name || 'file.pdf',
      mimeType: params.file?.type || 'application/pdf',
      sizeBytes: params.file?.size || 1024,
      bucket: 'rtiqa-local-dev-bucket',
      storageProvider: 'LOCAL_FALLBACK',
      checksum: 'sha256_mock',
      uploadedBy: 'teacher-1',
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      status: 'UPLOADED',
      createdAt: '2026-05-10T00:00:00.000Z',
    }),
  };

  const result = await build({
    entryPoints: ['src/platform/pages/AssignmentsPage.tsx'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    plugins: [
      {
        name: 'assignment-attachments-boundary',
        setup(builder) {
          builder.onResolve({ filter: /^assignment-attachments-boundary$/ }, () => ({
            path: 'assignment-attachments-boundary',
            external: true,
          }));
          builder.onResolve({ filter: /^react$/ }, (args) =>
            args.importer.endsWith('AssignmentsPage.tsx')
              ? { path: 'hooks', namespace: 'fixture' }
              : { path: 'react', external: true },
          );
          builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
          builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
          builder.onResolve({ filter: /components\/(?:Modal|FileUploadZone|AttachmentViewer)$/ }, (args) => ({
            path: args.path.split('/').pop()!,
            namespace: 'widget',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'widget' }, (args) => ({
            contents:
              args.path === 'Modal'
                ? "import React from 'react'; export function Modal(props) { return props.isOpen ? React.createElement('section', null, props.children) : null; }"
                : `export function ${args.path}() { return null; }`,
          }));
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
            contents:
              args.path === 'auth'
                ? "export const usePlatformAuth = () => require('assignment-attachments-boundary').auth;"
                : args.path === 'api'
                ? "export const platformApi = require('assignment-attachments-boundary').api;"
                : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('assignment-attachments-boundary').hooks;",
          }));
        },
      },
    ],
  });

  const module = { exports: {} as { AssignmentsPage: () => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) =>
      name === 'assignment-attachments-boundary'
        ? { api, hooks, auth: { user: { id: 'teacher-1', role } } }
        : nativeRequire(name),
    module,
    module.exports,
  );

  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 8; count++) {
      cursor = 0;
      dirty = false;
      queued = [];
      tree = module.exports.AssignmentsPage();
      for (const effect of queued) effect();
      if (!dirty) return tree;
    }
    throw new Error('Assignment hooks did not settle');
  };

  const controls = () => elements(render());
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const flush = async () => {
    render();
    await new Promise<void>((resolve) => setImmediate(resolve));
    render();
  };
  const button = (label: string) => {
    const found = controls().find((node) => node.type === 'button' && renderToStaticMarkup(node).includes(label));
    assert.ok(found, 'button must exist: ' + label);
    return found;
  };
  const dispose = () => {
    disposed = true;
    for (const close of cleanup.values()) close();
  };

  await flush();
  return {
    api,
    render,
    controls,
    html,
    flush,
    button,
    dispose,
    setAssignmentsList: (next: typeof assignmentsList) => {
      assignmentsList = next;
    },
  };
}

describe('Assignments Blocker #2 — Teacher Assignment Attachments (UI + PostgreSQL Integration)', () => {
  describe('Part 1: Frontend Create-First -> Upload-Second Lifecycle & Partial Failure Recovery', () => {
    it('Scenario A & B: does NOT pass fake asg_draft_* resourceId, creates assignment FIRST, and uploads attachment SECOND with real assignment.id', async () => {
      const page = await createAssignmentsPageHost('TEACHER');
      try {
        const callOrder: Array<{ method: string; payload: any }> = [];
        page.api.createAssignment = async (payload: any) => {
          callOrder.push({ method: 'createAssignment', payload });
          const created = {
            id: 'asg_created_real_001',
            courseId: payload.courseId,
            title: payload.title,
            description: payload.description || '',
            maxScore: payload.maxScore,
            dueDate: payload.dueDate,
          };
          page.setAssignmentsList([created, fixtureAssignmentA]);
          return { data: created };
        };
        page.api.uploadFileToStorage = async (params: any) => {
          callOrder.push({ method: 'uploadFileToStorage', payload: params });
          return {
            id: `storage_for_${params.resourceId}`,
            organizationId: 'org_1',
            objectKey: `org_1/${params.resourceType}/${params.resourceId}/${params.file?.name || 'file.pdf'}`,
            originalName: params.file?.name || 'file.pdf',
            mimeType: params.file?.type || 'application/pdf',
            sizeBytes: params.file?.size || 1024,
            bucket: 'rtiqa-local-dev-bucket',
            storageProvider: 'LOCAL_FALLBACK',
            checksum: 'sha256_mock',
            uploadedBy: 'teacher-1',
            resourceType: params.resourceType,
            resourceId: params.resourceId,
            status: 'UPLOADED',
            createdAt: '2026-05-10T00:00:00.000Z',
          };
        };

        // Open Create Assignment modal
        page.button('إنشاء واجب جديد').props.onClick();
        page.render();

        const uploadZone = page
          .controls()
          .find(
            (node) =>
              typeof node.type === 'function' &&
              node.type.name === 'FileUploadZone' &&
              node.props.resourceType === 'assignment_attachment',
          );
        assert.ok(uploadZone, 'FileUploadZone for assignment_attachment must exist in Create modal');

        // Scenario A: Must NEVER use fake draft IDs like asg_draft_${Date.now()}
        assert.equal(
          String(uploadZone.props.resourceId || '').startsWith('asg_draft_'),
          false,
          `Expected resourceId NOT to start with asg_draft_, got "${uploadZone.props.resourceId}"`,
        );
        assert.equal(
          uploadZone.props.deferUpload,
          true,
          'Expected FileUploadZone in Create Assignment modal to enable deferUpload=true',
        );
        assert.equal(
          typeof uploadZone.props.onFileSelect,
          'function',
          'Expected FileUploadZone to receive onFileSelect callback for deferred upload',
        );

        // Select a file before submitting the form
        const mockPdfFile = new File(['%PDF-1.4 worksheet content'], 'physics_sheet.pdf', {
          type: 'application/pdf',
        });
        uploadZone.props.onFileSelect(mockPdfFile);
        page.render();

        // Verify no upload happened before form submit
        assert.equal(
          callOrder.filter((c) => c.method === 'uploadFileToStorage').length,
          0,
          'File must NOT be uploaded before the assignment is created',
        );

        // Fill form fields & submit
        const titleInput = page.controls().find((node) => node.type === 'input' && node.props.type === 'text')!;
        const dueInput = page.controls().find((node) => node.type === 'input' && node.props.type === 'datetime-local')!;
        const courseSelect = page.controls().find((node) => node.type === 'select' && node.props['aria-label'] === 'مقرر الواجب')!;

        titleInput.props.onChange({ target: { value: 'واجب الحركة الدورانية' } });
        dueInput.props.onChange({ target: { value: '2027-05-10T12:30' } });
        courseSelect.props.onChange({ target: { value: 'course-a' } });

        const createForm = page.controls().find((node) => node.type === 'form')!;
        await createForm.props.onSubmit({ preventDefault() {} });
        await page.flush();

        // Scenario B: Verify exact ordering: createAssignment first, uploadFileToStorage second with real assignment ID
        assert.deepEqual(
          callOrder.map((c) => c.method),
          ['createAssignment', 'uploadFileToStorage'],
          'Expected createAssignment to run FIRST and uploadFileToStorage to run SECOND',
        );

        assert.equal(callOrder[1].payload.resourceType, 'assignment_attachment');
        assert.equal(callOrder[1].payload.resourceId, 'asg_created_real_001');
        assert.equal(callOrder[1].payload.file.name, 'physics_sheet.pdf');

        // Scenario F (UI): AttachmentViewer renders for the newly created assignment with incremented refreshTrigger
        const attachmentViewer = page
          .controls()
          .find(
            (node) =>
              typeof node.type === 'function' &&
              node.type.name === 'AttachmentViewer' &&
              node.props.resourceType === 'assignment_attachment',
          );
        assert.ok(attachmentViewer, 'AttachmentViewer should render on assignment details');
        assert.equal(attachmentViewer.props.resourceId, 'asg_created_real_001');
        assert.ok((attachmentViewer.props.refreshTrigger ?? 0) >= 1, 'AttachmentViewer refreshTrigger should increment');
      } finally {
        page.dispose();
      }
    });

    it('Scenario G: handles upload failure after assignment creation honestly and retries upload without duplicating the assignment', async () => {
      const page = await createAssignmentsPageHost('TEACHER');
      try {
        let createCounter = 0;
        let uploadAttempt = 0;
        const uploadResourceIds: string[] = [];

        page.api.createAssignment = async (payload: any) => {
          createCounter += 1;
          const created = {
            id: `asg_single_create_${createCounter}`,
            courseId: payload.courseId,
            title: payload.title,
            description: payload.description || '',
            maxScore: payload.maxScore,
            dueDate: payload.dueDate,
          };
          page.setAssignmentsList([created, fixtureAssignmentA]);
          return { data: created };
        };

        page.api.uploadFileToStorage = async (params: any) => {
          uploadAttempt += 1;
          uploadResourceIds.push(params.resourceId);
          if (uploadAttempt === 1) {
            throw new Error('STORAGE_UPLOAD_NETWORK_ERROR');
          }
          return {
            id: 'storage_recovered_001',
            organizationId: 'org_1',
            objectKey: `org_1/assignment_attachment/${params.resourceId}/retry.pdf`,
            originalName: params.file.name,
            mimeType: params.file.type,
            sizeBytes: params.file.size,
            bucket: 'rtiqa-local-dev-bucket',
            storageProvider: 'LOCAL_FALLBACK',
            checksum: 'sha256_retry',
            uploadedBy: 'teacher-1',
            resourceType: params.resourceType,
            resourceId: params.resourceId,
            status: 'UPLOADED',
            createdAt: '2026-05-11T00:00:00.000Z',
          };
        };

        page.button('إنشاء واجب جديد').props.onClick();
        page.render();

        const uploadZone = page
          .controls()
          .find(
            (node) =>
              typeof node.type === 'function' &&
              node.type.name === 'FileUploadZone' &&
              node.props.resourceType === 'assignment_attachment',
          )!;
        assert.equal(typeof uploadZone.props.onFileSelect, 'function');

        const mockFile = new File(['retry content'], 'retry_sheet.pdf', { type: 'application/pdf' });
        uploadZone.props.onFileSelect(mockFile);
        page.render();

        const titleInput = page.controls().find((node) => node.type === 'input' && node.props.type === 'text')!;
        const dueInput = page.controls().find((node) => node.type === 'input' && node.props.type === 'datetime-local')!;
        const courseSelect = page.controls().find((node) => node.type === 'select' && node.props['aria-label'] === 'مقرر الواجب')!;

        titleInput.props.onChange({ target: { value: 'واجب اختبار إعادة الرفع' } });
        dueInput.props.onChange({ target: { value: '2027-05-10T12:30' } });
        courseSelect.props.onChange({ target: { value: 'course-a' } });

        // Attempt 1: createAssignment succeeds, uploadFileToStorage fails
        const createForm = page.controls().find((node) => node.type === 'form')!;
        await createForm.props.onSubmit({ preventDefault() {} });
        await page.flush();

        assert.equal(createCounter, 1, 'createAssignment should have been called once');
        assert.equal(uploadAttempt, 1, 'uploadFileToStorage should have been attempted once');

        // Modal must stay open and show an honest partial-failure alert
        const renderedHtml = page.html();
        assert.ok(
          renderedHtml.includes('تم إنشاء الواجب') && renderedHtml.includes('رفع'),
          `Expected honest partial-failure message in modal, got HTML without it`,
        );

        // Attempt 2 (Retry): Teacher submits again in the open modal -> MUST NOT call createAssignment again!
        const retryForm = page.controls().find((node) => node.type === 'form');
        assert.ok(retryForm, 'Create modal form must remain open for retry');
        await retryForm.props.onSubmit({ preventDefault() {} });
        await page.flush();

        assert.equal(createCounter, 1, 'Retrying attachment upload MUST NOT create a duplicate assignment');
        assert.equal(uploadAttempt, 2, 'uploadFileToStorage should be called a second time on retry');
        assert.deepEqual(uploadResourceIds, ['asg_single_create_1', 'asg_single_create_1']);

        // Modal should now be closed after successful retry
        assert.equal(page.controls().find((node) => node.type === 'form'), undefined, 'Create modal should close after retry upload succeeds');
      } finally {
        page.dispose();
      }
    });

    it('Scenario H: creating an assignment without an attachment works normally without calling uploadFileToStorage', async () => {
      const page = await createAssignmentsPageHost('TEACHER');
      try {
        let createCalled = 0;
        let uploadCalled = 0;
        page.api.createAssignment = async (payload: any) => {
          createCalled += 1;
          return {
            data: {
              id: 'asg_no_attachment_1',
              courseId: payload.courseId,
              title: payload.title,
              description: payload.description || '',
              maxScore: payload.maxScore,
              dueDate: payload.dueDate,
            },
          };
        };
        page.api.uploadFileToStorage = async () => {
          uploadCalled += 1;
          throw new Error('Should not be called');
        };

        page.button('إنشاء واجب جديد').props.onClick();
        page.render();

        const titleInput = page.controls().find((node) => node.type === 'input' && node.props.type === 'text')!;
        const dueInput = page.controls().find((node) => node.type === 'input' && node.props.type === 'datetime-local')!;
        const courseSelect = page.controls().find((node) => node.type === 'select' && node.props['aria-label'] === 'مقرر الواجب')!;

        titleInput.props.onChange({ target: { value: 'واجب بدون مرفق' } });
        dueInput.props.onChange({ target: { value: '2027-05-10T12:30' } });
        courseSelect.props.onChange({ target: { value: 'course-a' } });

        const createForm = page.controls().find((node) => node.type === 'form')!;
        await createForm.props.onSubmit({ preventDefault() {} });
        await page.flush();

        assert.equal(createCalled, 1);
        assert.equal(uploadCalled, 0);
        assert.equal(page.controls().find((node) => node.type === 'form'), undefined, 'Modal should close');
      } finally {
        page.dispose();
      }
    });
  });

  describe('Part 2: Backend PostgreSQL Storage & Assignment Attachment Authorization + Tenant Isolation (Scenarios C, D, E, F)', () => {
    let pglite: PGlite;
    let server: http.Server;
    let baseUrl: string;

    let orgAId: string;
    let orgBId: string;
    let courseAId: string;
    let courseBId: string;

    let teacherAssignedA: User;
    let teacherUnassignedA: User;
    let orgAdminA: User;
    let studentA: User;
    let teacherB: User;
    let orgAdminB: User;

    let tokenTeacherAssignedA: string;
    let tokenTeacherUnassignedA: string;
    let tokenOrgAdminA: string;
    let tokenStudentA: string;
    let tokenTeacherB: string;
    let tokenOrgAdminB: string;

    before(async () => {
      await closePostgresPool();
      for (const key of envKeys) delete process.env[key];
      process.env.NODE_ENV = 'test';
      process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_asg_b2';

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
      resetStorageServiceForTesting({ provider: 'memory' });
      process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_assignments_blocker2';
      assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

      const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      orgAId = `org_a_${suffix}`;
      orgBId = `org_b_${suffix}`;
      const yearAId = `year_a_${suffix}`;
      const yearBId = `year_b_${suffix}`;
      const termAId = `term_a_${suffix}`;
      const termBId = `term_b_${suffix}`;
      const gradeAId = `grade_a_${suffix}`;
      const gradeBId = `grade_b_${suffix}`;
      const classAId = `class_a_${suffix}`;
      const classBId = `class_b_${suffix}`;
      const subjAId = `subj_a_${suffix}`;
      const subjBId = `subj_b_${suffix}`;
      courseAId = `course_a_${suffix}`;
      courseBId = `course_b_${suffix}`;

      await pglite.query(
        `INSERT INTO organizations (id, slug, name) VALUES ($1, $2, 'School A'), ($3, $4, 'School B')`,
        [orgAId, `school-a-${suffix}`, orgBId, `school-b-${suffix}`],
      );
      await pglite.query(
        `INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current)
         VALUES ($1, $2, '2026-2027', '2026-09-01', '2027-06-30', TRUE),
                ($3, $4, '2026-2027', '2026-09-01', '2027-06-30', TRUE)`,
        [yearAId, orgAId, yearBId, orgBId],
      );
      await pglite.query(
        `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date, is_current)
         VALUES ($1, $2, $3, 'Term 1', '2026-09-01', '2027-01-31', TRUE),
                ($4, $5, $6, 'Term 1', '2026-09-01', '2027-01-31', TRUE)`,
        [termAId, orgAId, yearAId, termBId, orgBId, yearBId],
      );
      await pglite.query(
        `INSERT INTO grade_levels (id, organization_id, name, sequence_order)
         VALUES ($1, $2, 'Grade 10', 10),
                ($3, $4, 'Grade 10', 10)`,
        [gradeAId, orgAId, gradeBId, orgBId],
      );
      await pglite.query(
        `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
         VALUES ($1, $2, $3, 'Grade 10A', 30),
                ($4, $5, $6, 'Grade 10B', 30)`,
        [classAId, orgAId, gradeAId, classBId, orgBId, gradeBId],
      );
      await pglite.query(
        `INSERT INTO subjects (id, organization_id, name, code)
         VALUES ($1, $2, 'Physics', 'PHY101'),
                ($3, $4, 'Chemistry', 'CHM101')`,
        [subjAId, orgAId, subjBId, orgBId],
      );

      teacherAssignedA = {
        id: `t_assigned_a_${suffix}`,
        email: `t.assigned.a.${suffix}@rtiqa.edu`,
        fullName: 'معلم المقرر أ',
        role: 'TEACHER',
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      teacherUnassignedA = {
        id: `t_unassigned_a_${suffix}`,
        email: `t.unassigned.a.${suffix}@rtiqa.edu`,
        fullName: 'معلم غير مسند أ',
        role: 'TEACHER',
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      orgAdminA = {
        id: `admin_a_${suffix}`,
        email: `admin.a.${suffix}@rtiqa.edu`,
        fullName: 'مدير مدرسة أ',
        role: 'ORG_ADMIN',
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      studentA = {
        id: `student_a_${suffix}`,
        email: `student.a.${suffix}@rtiqa.edu`,
        fullName: 'طالب مدرسة أ',
        role: 'STUDENT',
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      teacherB = {
        id: `t_b_${suffix}`,
        email: `t.b.${suffix}@rtiqa.edu`,
        fullName: 'معلم مدرسة ب',
        role: 'TEACHER',
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      orgAdminB = {
        id: `admin_b_${suffix}`,
        email: `admin.b.${suffix}@rtiqa.edu`,
        fullName: 'مدير مدرسة ب',
        role: 'ORG_ADMIN',
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      for (const u of [teacherAssignedA, teacherUnassignedA, orgAdminA, studentA, teacherB, orgAdminB]) {
        await pglite.query(
          `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
           VALUES ($1, NULL, $2, $3, 'GUEST', TRUE)`,
          [u.id, u.email, u.fullName],
        );
      }

      const memberships: Array<{ id: string; user: User; orgId: string; role: User['role'] }> = [
        { id: `mem_ta_${suffix}`, user: teacherAssignedA, orgId: orgAId, role: 'TEACHER' },
        { id: `mem_tu_${suffix}`, user: teacherUnassignedA, orgId: orgAId, role: 'TEACHER' },
        { id: `mem_aa_${suffix}`, user: orgAdminA, orgId: orgAId, role: 'ORG_ADMIN' },
        { id: `mem_sa_${suffix}`, user: studentA, orgId: orgAId, role: 'STUDENT' },
        { id: `mem_tb_${suffix}`, user: teacherB, orgId: orgBId, role: 'TEACHER' },
        { id: `mem_ab_${suffix}`, user: orgAdminB, orgId: orgBId, role: 'ORG_ADMIN' },
      ];

      for (const m of memberships) {
        await pglite.query(
          `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id)
           VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
          [m.id, m.user.id, m.orgId, m.role, m.user.id === studentA.id ? classAId : null],
        );
      }

      await pglite.query(
        `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
         VALUES ($1, $2, $3, '1011223344', '2011-05-10', 'MALE', '2026-09-01', 'ولي أمر الطالب', '+966500000101', 'FATHER', 'ACTIVE')`,
        [`srec_sa_${suffix}`, orgAId, studentA.id],
      );

      await pglite.query(
        `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, status)
         VALUES ($1, $2, $3, $4, $5, 'ACTIVE')`,
        [`enr_sa_${suffix}`, orgAId, studentA.id, classAId, yearAId],
      );

      // Note: courseA has teacherUnassignedA as legacy courses.teacher_id or orgAdminA, while teacherAssignedA is assigned via teacher_assignments!
      await pglite.query(
        `INSERT INTO courses (id, organization_id, subject_id, classroom_id, teacher_id, term_id, title)
         VALUES ($1, $2, $3, $4, $5, $6, 'فيزياء 10 أ'),
                ($7, $8, $9, $10, $11, $12, 'كيمياء 10 ب')`,
        [courseAId, orgAId, subjAId, classAId, orgAdminA.id, termAId, courseBId, orgBId, subjBId, classBId, teacherB.id, termBId],
      );

      await pglite.query(
        `INSERT INTO teacher_assignments (id, organization_id, teacher_id, classroom_id, subject_id, course_id, academic_year_id, role, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'PRIMARY_TEACHER', 'ACTIVE')`,
        [`ta_a_${suffix}`, orgAId, teacherAssignedA.id, classAId, subjAId, courseAId, yearAId],
      );

      tokenTeacherAssignedA = generateToken(teacherAssignedA, orgAId, 'TEACHER', `mem_ta_${suffix}`, 'ORGANIZATION');
      tokenTeacherUnassignedA = generateToken(teacherUnassignedA, orgAId, 'TEACHER', `mem_tu_${suffix}`, 'ORGANIZATION');
      tokenOrgAdminA = generateToken(orgAdminA, orgAId, 'ORG_ADMIN', `mem_aa_${suffix}`, 'ORGANIZATION');
      tokenStudentA = generateToken(studentA, orgAId, 'STUDENT', `mem_sa_${suffix}`, 'ORGANIZATION');
      tokenTeacherB = generateToken(teacherB, orgBId, 'TEACHER', `mem_tb_${suffix}`, 'ORGANIZATION');
      tokenOrgAdminB = generateToken(orgAdminB, orgBId, 'ORG_ADMIN', `mem_ab_${suffix}`, 'ORGANIZATION');

      const app = express();
      app.use(express.json());
      app.use('/api/v1', platformApiRouter);

      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address() as { port: number };
          baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
          resolve();
        });
      });
    });

    after(async () => {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      pg.Pool.prototype.query = originalPoolQuery;
      pg.Pool.prototype.connect = originalPoolConnect;
      pg.Pool.prototype.end = originalPoolEnd;
      await closePostgresPool();
      await pglite?.close();
      for (const key of envKeys) {
        if (savedEnv[key] === undefined) delete process.env[key];
        else process.env[key] = savedEnv[key];
      }
    });

    async function apiJson(path: string, token: string, options: RequestInit = {}) {
      const res = await fetch(`${baseUrl}${path}`, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(options.headers || {}),
        },
      });
      const body = await res.json().catch(() => null);
      return { status: res.status, body };
    }

    it('Scenario C, D, E, F: creates assignment in PostgreSQL, binds uploaded attachment to real assignment.id, enforces Teacher & Tenant Isolation, and serves attachment for display', async () => {
      // 1. Scenario D (Draft/Fake ID rejection): Neither TEACHER nor ORG_ADMIN can upload an assignment_attachment to a fake asg_draft_* ID
      const fakeDraftId = `asg_draft_${Date.now()}`;
      const fakeTeacherUpload = await apiJson('/storage/upload-url', tokenTeacherAssignedA, {
        method: 'POST',
        body: JSON.stringify({
          filename: 'draft.pdf',
          contentType: 'application/pdf',
          sizeBytes: 512,
          resourceType: 'assignment_attachment',
          resourceId: fakeDraftId,
        }),
      });
      assert.equal(
        fakeTeacherUpload.status,
        403,
        `Teacher upload to non-existent draft assignment ID must be rejected with 403, got ${fakeTeacherUpload.status}: ${JSON.stringify(fakeTeacherUpload.body)}`,
      );

      const fakeAdminUpload = await apiJson('/storage/upload-url', tokenOrgAdminA, {
        method: 'POST',
        body: JSON.stringify({
          filename: 'draft.pdf',
          contentType: 'application/pdf',
          sizeBytes: 512,
          resourceType: 'assignment_attachment',
          resourceId: fakeDraftId,
        }),
      });
      assert.equal(
        fakeAdminUpload.status,
        403,
        `Even ORG_ADMIN upload to non-existent draft assignment ID must be rejected with 403, got ${fakeAdminUpload.status}: ${JSON.stringify(fakeAdminUpload.body)}`,
      );

      // 2. Step 1 of Create-First -> Upload-Second: TeacherAssignedA creates the assignment in PostgreSQL
      const createRes = await apiJson('/assignments', tokenTeacherAssignedA, {
        method: 'POST',
        body: JSON.stringify({
          courseId: courseAId,
          title: 'واجب قوانين نيوتن',
          description: 'يرجى قراءة الملف المرفق وحل المسائل',
          dueDate: '2026-11-01',
          maxScore: 50,
          attachments: [],
        }),
      });
      assert.equal(createRes.status, 200, `Expected 200 OK, got ${createRes.status}: ${JSON.stringify(createRes.body)}`);
      const realAssignmentId = createRes.body.data.id as string;
      assert.ok(realAssignmentId && !realAssignmentId.startsWith('asg_draft_'));

      // 3. Scenario D (Unauthorized Teacher in same Org): TeacherUnassignedA cannot upload attachment to Course A's assignment
      const unassignedUpload = await apiJson('/storage/upload-url', tokenTeacherUnassignedA, {
        method: 'POST',
        body: JSON.stringify({
          filename: 'unauthorized.pdf',
          contentType: 'application/pdf',
          sizeBytes: 512,
          resourceType: 'assignment_attachment',
          resourceId: realAssignmentId,
        }),
      });
      assert.equal(unassignedUpload.status, 403, 'Unassigned teacher in same org must get 403 when uploading assignment_attachment');

      // 4. Scenario E (Cross-Tenant Upload Isolation): TeacherB and OrgAdminB from Organization B cannot upload attachment to Organization A's assignment
      for (const crossTenantToken of [tokenTeacherB, tokenOrgAdminB]) {
        const crossUpload = await apiJson('/storage/upload-url', crossTenantToken, {
          method: 'POST',
          body: JSON.stringify({
            filename: 'cross_tenant.pdf',
            contentType: 'application/pdf',
            sizeBytes: 512,
            resourceType: 'assignment_attachment',
            resourceId: realAssignmentId,
          }),
        });
        assert.equal(crossUpload.status, 403, 'Cross-tenant user must get 403 when uploading to another org assignment');
      }

      // 5. Scenario C (Authorized Teacher uploads attachment to real assignment.id):
      const fileContent = Buffer.from('%PDF-1.4 Newton Laws Worksheet Content', 'utf8');
      const presignRes = await apiJson('/storage/upload-url', tokenTeacherAssignedA, {
        method: 'POST',
        body: JSON.stringify({
          filename: 'newton_worksheet.pdf',
          contentType: 'application/pdf',
          sizeBytes: fileContent.byteLength,
          resourceType: 'assignment_attachment',
          resourceId: realAssignmentId,
        }),
      });
      assert.equal(presignRes.status, 200, `Expected 200 on upload-url, got ${presignRes.status}: ${JSON.stringify(presignRes.body)}`);

      const { storageObjectId, objectKey } = presignRes.body.data as {
        storageObjectId: string;
        objectKey: string;
      };
      assert.ok(storageObjectId);
      assert.ok(objectKey.includes(realAssignmentId));

      // Finalize upload via POST /storage/finalize/:id
      const finalizeRes = await apiJson(`/storage/finalize/${storageObjectId}`, tokenTeacherAssignedA, {
        method: 'POST',
      });
      assert.equal(finalizeRes.status, 200, `POST /storage/finalize/:id should succeed, got ${finalizeRes.status}: ${JSON.stringify(finalizeRes.body)}`);
      assert.equal(finalizeRes.body.data.status, 'UPLOADED');
      assert.equal(finalizeRes.body.data.resourceType, 'assignment_attachment');
      assert.equal(finalizeRes.body.data.resourceId, realAssignmentId);

      // Verify directly in PostgreSQL storage_objects table
      const dbRowRes = await pglite.query<{
        id: string;
        organization_id: string;
        resource_type: string;
        resource_id: string;
        status: string;
        original_filename: string;
      }>(`SELECT id, organization_id, resource_type, resource_id, status, original_filename FROM storage_objects WHERE id = $1`, [
        storageObjectId,
      ]);
      assert.equal(dbRowRes.rows.length, 1);
      assert.deepEqual(dbRowRes.rows[0], {
        id: storageObjectId,
        organization_id: orgAId,
        resource_type: 'assignment_attachment',
        resource_id: realAssignmentId,
        status: 'UPLOADED',
        original_filename: 'newton_worksheet.pdf',
      });

      // 6. Scenario F (Display Attachment in Assignment Details):
      for (const viewerToken of [tokenTeacherAssignedA, tokenStudentA]) {
        const listRes = await apiJson(`/storage/resource/assignment_attachment/${realAssignmentId}`, viewerToken);
        assert.equal(listRes.status, 200);
        assert.equal(listRes.body.data.length, 1);
        assert.equal(listRes.body.data[0].id, storageObjectId);
        assert.equal(listRes.body.data[0].resourceId, realAssignmentId);
        assert.equal(listRes.body.data[0].originalFilename, 'newton_worksheet.pdf');

        const downloadUrlRes = await apiJson(`/storage/download-url/${storageObjectId}`, viewerToken);
        assert.equal(downloadUrlRes.status, 200);
        assert.ok(downloadUrlRes.body.data.downloadUrl);
      }

      // 7. Scenario E (Cross-Tenant Read/Download/Delete Isolation):
      for (const crossTenantToken of [tokenTeacherB, tokenOrgAdminB]) {
        const crossList = await apiJson(`/storage/resource/assignment_attachment/${realAssignmentId}`, crossTenantToken);
        assert.equal(crossList.status, 200);
        assert.deepEqual(crossList.body.data, [], 'Cross-tenant listing must return empty array');

        const crossDownload = await apiJson(`/storage/download-url/${storageObjectId}`, crossTenantToken);
        assert.equal(crossDownload.status, 404, 'Cross-tenant download-url must return 404');

        const crossDelete = await apiJson(`/storage/${storageObjectId}`, crossTenantToken, { method: 'DELETE' });
        assert.equal(crossDelete.status, 404, 'Cross-tenant delete must return 404');
      }
    });
  });
});
