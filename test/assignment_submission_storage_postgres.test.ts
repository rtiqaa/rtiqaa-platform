import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { generateToken } from '../server/platform/auth.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import type { IStorageProvider, StorageObjectHeadResult } from '../server/platform/storage/types.ts';
import { resetStorageServiceForTesting } from '../server/platform/storage/service.ts';
import { storagePersistence } from '../server/platform/storage/persistence.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing assignment storage integration tests outside an isolated loopback test database');
  }
}

const runNode = promisify(execFile);

class TestObjectStorageProvider implements IStorageProvider {
  private objects = new Map<string, StorageObjectHeadResult>();
  private downloadFailure?: Error;

  failNextDownload(message: string): void { this.downloadFailure = new Error(message); }

  async createPresignedUploadUrl(key: string): Promise<string> {
    return `https://mock-storage.invalid/upload/${encodeURIComponent(key)}`;
  }

  createPresignedDownloadUrl(key: string): Promise<string> {
    const failure = this.downloadFailure;
    this.downloadFailure = undefined;
    return failure ? Promise.reject(failure) : Promise.resolve(`https://mock-storage.invalid/download/${encodeURIComponent(key)}`);
  }

  async headObject(key: string): Promise<StorageObjectHeadResult> {
    return this.objects.get(key) ?? { exists: false };
  }

  async deleteObject(key: string): Promise<boolean> {
    this.objects.delete(key);
    return true;
  }

  completeUpload(key: string, sizeBytes: number, contentType: string): void {
    this.objects.set(key, { exists: true, sizeBytes, contentType, etag: 'test-etag' });
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL assignment submission object storage authorization', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let identityPool: pg.Pool;
  let repository: PostgresIdentityRepository;
  let server: Server | undefined;
  let base = '';
  let provider: TestObjectStorageProvider;
  let storageObjectId = '';
  let courseId = '';
  let assignmentId = '';
  let otherAssignmentId = '';
  const suffix = randomUUID().replaceAll('-', '');
  const orgId = `storage_org_${suffix}`;
  const otherOrgId = `storage_other_${suffix}`;
  const classroomId = `storage_class_${suffix}`;
  const yearId = `storage_year_${suffix}`;
  const termId = `storage_term_${suffix}`;
  const subjectId = `storage_subject_${suffix}`;
  const studentId = `storage_student_${suffix}`;
  const otherStudentId = `storage_peer_${suffix}`;
  const assignedTeacherId = `storage_teacher_${suffix}`;
  const unassignedTeacherId = `storage_unassigned_${suffix}`;
  const courseOwnerId = `storage_owner_${suffix}`;
  const organizationAdminId = `storage_admin_${suffix}`;
  const otherOrgTeacherId = `storage_other_teacher_${suffix}`;
  const foreignUserId = `storage_foreign_${suffix}`;
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_SECRET: process.env.AUTH_SECRET,
    STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
    S3_BUCKET: process.env.S3_BUCKET,
  };
  let tokens: Record<string, string> = {};

  async function startApp(): Promise<void> {
    const app = await createApp({ identityRepository: repository });
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  }

  async function stopApp(): Promise<void> {
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }

  async function request(method: string, route: string, token: string, body?: unknown) {
    const response = await fetch(`${base}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  }

  async function tokenFor(
    userId: string,
    organizationId: string,
    membershipId: string,
    role: 'STUDENT' | 'TEACHER' | 'ORG_ADMIN',
  ) {
    const user = await repository.getUserById(userId);
    assert.ok(user);
    return generateToken(user, organizationId, role, membershipId, 'ORGANIZATION');
  }

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = productionTls.connectionString;
    process.env.AUTH_SECRET = 'isolated-assignment-storage-test-secret';
    pool = new pg.Pool({ connectionString, max: 6 });
    identityPool = new pg.Pool({ connectionString, max: 4 });
    repository = new PostgresIdentityRepository(() => identityPool);

    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const relative of [
      '../src/db/schema.sql',
      '../src/db/migrations/002_universal_identity_and_sis.sql',
      '../src/db/migrations/003_durable_identity.sql',
    ]) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    await pool.query("INSERT INTO _schema_migrations(version) VALUES ('001_initial_schema'), ('002_universal_identity_and_sis'), ('003_durable_identity')");

    await pool.query(
      'INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1),($2,$2,$2)',
      [orgId, otherOrgId],
    );
    await pool.query(
      "INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES($1,$2,'2026-2027','2026-09-01','2027-06-30',TRUE)",
      [yearId, orgId],
    );
    await pool.query(
      "INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date) VALUES($1,$2,$3,'Term 1','2026-09-01','2027-01-31')",
      [termId, orgId, yearId],
    );
    const gradeId = `storage_grade_${suffix}`;
    await pool.query('INSERT INTO grade_levels(id,organization_id,name) VALUES($1,$2,$3)', [gradeId, orgId, 'Grade 8']);
    await pool.query('INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES($1,$2,$3,$4)', [classroomId, orgId, gradeId, '8-A']);
    await pool.query('INSERT INTO subjects(id,organization_id,name,code) VALUES($1,$2,$3,$4)', [subjectId, orgId, 'Science', `SCI-${suffix.slice(0, 8)}`]);

    const actorFixtures = [
      [studentId, orgId, 'STUDENT', classroomId],
      [otherStudentId, orgId, 'STUDENT', classroomId],
      [assignedTeacherId, orgId, 'TEACHER', null],
      [unassignedTeacherId, orgId, 'TEACHER', null],
      [courseOwnerId, orgId, 'TEACHER', null],
      [organizationAdminId, orgId, 'ORG_ADMIN', null],
      [foreignUserId, otherOrgId, 'STUDENT', null],
      [otherOrgTeacherId, otherOrgId, 'TEACHER', null],
    ] as const;
    for (const [id, organizationId, role, classroom] of actorFixtures) {
      await pool.query(
        'INSERT INTO users(id,organization_id,email,full_name,role,classroom_id,is_active) VALUES($1,$2,$3,$4,$5,$6,TRUE)',
        [id, organizationId, `${id}@example.test`, id, role, classroom],
      );
      const membershipId = `member_${id}`;
      await pool.query(
        "INSERT INTO organization_memberships(id,user_id,organization_id,role,status,classroom_id) VALUES($1,$2,$3,$4,'ACTIVE',$5)",
        [membershipId, id, organizationId, role, classroom],
      );
      tokens[id] = await tokenFor(id, organizationId, membershipId, role);
    }

    for (const id of [studentId, otherStudentId]) {
      await pool.query(
        `INSERT INTO student_records(
          id,organization_id,student_id,national_id,date_of_birth,gender,admission_date,
          emergency_contact_name,emergency_contact_phone,emergency_contact_relationship
        ) VALUES($1,$2,$3,$4,'2012-01-01','FEMALE','2026-09-01','Guardian','+967777000001','GUARDIAN')`,
        [`record_${id}`, orgId, id, `national_${id}`],
      );
      await pool.query(
        'INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id) VALUES($1,$2,$3,$4,$5)',
        [`enrollment_${id}`, orgId, id, classroomId, yearId],
      );
    }

    courseId = `storage_course_${suffix}`;
    assignmentId = `storage_assignment_${suffix}`;
    otherAssignmentId = `storage_other_assignment_${suffix}`;
    await pool.query(
      'INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [courseId, orgId, subjectId, termId, courseOwnerId, classroomId, 'Persisted submission course'],
    );
    await pool.query(
      "INSERT INTO teacher_assignments(id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,status) VALUES($1,$2,$3,$4,$5,$6,$7,'ACTIVE')",
      [`grant_${suffix}`, orgId, assignedTeacherId, courseId, subjectId, classroomId, yearId],
    );
    await pool.query(
      "INSERT INTO assignments(id,organization_id,course_id,title,description,max_score,due_date) VALUES($1,$2,$3,'Upload-only answer','Stored in PostgreSQL',20,'2027-01-01')",
      [assignmentId, orgId, courseId],
    );
    await pool.query(
      "INSERT INTO assignments(id,organization_id,course_id,title,description,max_score,due_date) VALUES($1,$2,$3,'Another assignment','Stored in PostgreSQL',20,'2027-01-01')",
      [otherAssignmentId, orgId, courseId],
    );

    provider = new TestObjectStorageProvider();
    resetStorageServiceForTesting({ provider: 's3', bucket: 'isolated-test-bucket' }, provider);
    await startApp();
  });

  after(async () => {
    await stopApp();
    await closePostgresPool();
    await identityPool?.end();
    await pool?.end();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }

    await productionTls?.close();
    if (originalPostgresCa === undefined) Reflect.deleteProperty(process.env, "POSTGRES_CA_CERT");
    else process.env.POSTGRES_CA_CERT = originalPostgresCa;
  });

  it('persists uploaded submission metadata and enforces live membership, enrollment, assignment, and tenant scope after restart', async () => {
    const upload = await request('POST', '/storage/upload-url', tokens[studentId], {
      resourceType: 'assignment_submission',
      resourceId: assignmentId,
      filename: 'solution.pdf',
      contentType: 'application/pdf',
      sizeBytes: 512,
    });
    assert.equal(upload.status, 200, JSON.stringify(upload.body));
    storageObjectId = upload.body.data.storageObjectId;
    provider.completeUpload(upload.body.data.objectKey, 512, 'application/pdf');

    const finalized = await request('POST', `/storage/finalize/${storageObjectId}`, tokens[studentId]);
    assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
    assert.equal(finalized.body.data.status, 'UPLOADED');

    const fileAttachmentUrl = `/api/v1/storage/download-url/${encodeURIComponent(storageObjectId)}`;
    const submission = await request('POST', `/assignments/${assignmentId}/submit`, tokens[studentId], {
      submissionText: '',
      fileAttachmentUrl,
    });
    assert.equal(submission.status, 200, JSON.stringify(submission.body));
    assert.equal(submission.body.data.fileAttachmentUrl, fileAttachmentUrl);

    assert.equal((await pool.query('SELECT 1 FROM courses WHERE id=$1 AND organization_id=$2', [courseId, orgId])).rowCount, 1);
    assert.equal((await pool.query('SELECT 1 FROM assignments WHERE id=$1 AND organization_id=$2', [assignmentId, orgId])).rowCount, 1);
    assert.equal((await pool.query("SELECT 1 FROM student_enrollments WHERE student_id=$1 AND organization_id=$2 AND status='ACTIVE'", [studentId, orgId])).rowCount, 1);
    assert.equal((await pool.query("SELECT 1 FROM teacher_assignments WHERE teacher_id=$1 AND course_id=$2 AND status='ACTIVE'", [assignedTeacherId, courseId])).rowCount, 1);
    assert.equal((await pool.query('SELECT 1 FROM submissions WHERE assignment_id=$1 AND student_id=$2 AND file_attachment_url=$3', [assignmentId, studentId, fileAttachmentUrl])).rowCount, 1);
    assert.equal((await pool.query("SELECT 1 FROM storage_objects WHERE id=$1 AND organization_id=$2 AND status='UPLOADED'", [storageObjectId, orgId])).rowCount, 1);
    assert.ok(db.getCourseById(courseId, orgId) === undefined);
    assert.ok(db.getAssignmentById(assignmentId, orgId) === undefined);
    assert.ok(db.getStorageObjectById(storageObjectId, orgId) === undefined);

    const studentDelete = await request('DELETE', `/storage/${storageObjectId}`, tokens[studentId]);
    assert.equal(studentDelete.status, 409, JSON.stringify(studentDelete.body));
    assert.equal(studentDelete.body.error, 'STORAGE_OBJECT_IN_USE');
    const adminDelete = await request('DELETE', `/storage/${storageObjectId}`, tokens[organizationAdminId]);
    assert.equal(adminDelete.status, 409, JSON.stringify(adminDelete.body));
    assert.equal(adminDelete.body.error, 'STORAGE_OBJECT_IN_USE');
    assert.equal((await pool.query(
      "SELECT 1 FROM storage_objects WHERE id=$1 AND organization_id=$2 AND status='UPLOADED'",
      [storageObjectId, orgId],
    )).rowCount, 1, 'rejected deletes must leave the object uploaded');
    assert.equal((await provider.headObject(upload.body.data.objectKey)).exists, true,
      'rejected deletes must leave the provider object intact');

    assert.equal((await request('DELETE', `/storage/${storageObjectId}`, tokens[otherStudentId])).status, 403,
      'another student cannot delete the uploader-owned object');
    assert.equal((await request('DELETE', `/storage/${storageObjectId}`, tokens[foreignUserId])).status, 404,
      'another organization cannot delete the object');

    assert.equal((await request('GET', `/storage/download-url/${storageObjectId}`, tokens[studentId])).status, 200);
    assert.equal((await request('GET', `/storage/download-url/${storageObjectId}`, tokens[assignedTeacherId])).status, 200);
    assert.equal((await request('GET', `/storage/download-url/${storageObjectId}`, tokens[otherStudentId])).status, 403);
    assert.equal((await request('GET', `/storage/download-url/${storageObjectId}`, tokens[unassignedTeacherId])).status, 403);
    assert.equal((await request('GET', `/storage/download-url/${storageObjectId}`, tokens[foreignUserId])).status, 404);

    const disposableUpload = await request('POST', '/storage/upload-url', tokens[studentId], {
      resourceType: 'assignment_submission',
      resourceId: assignmentId,
      filename: 'draft.pdf',
      contentType: 'application/pdf',
      sizeBytes: 256,
    });
    assert.equal(disposableUpload.status, 200, JSON.stringify(disposableUpload.body));
    const disposableId = disposableUpload.body.data.storageObjectId as string;
    provider.completeUpload(disposableUpload.body.data.objectKey, 256, 'application/pdf');
    const disposableFinalized = await request('POST', `/storage/finalize/${disposableId}`, tokens[studentId]);
    assert.equal(disposableFinalized.status, 200, JSON.stringify(disposableFinalized.body));
    const disposableDelete = await request('DELETE', `/storage/${disposableId}`, tokens[studentId]);
    assert.equal(disposableDelete.status, 200, JSON.stringify(disposableDelete.body));
    assert.equal((await pool.query(
      "SELECT 1 FROM storage_objects WHERE id=$1 AND organization_id=$2 AND status='DELETED'",
      [disposableId, orgId],
    )).rowCount, 1, 'an unreferenced uploaded object remains deletable');
    assert.equal((await provider.headObject(disposableUpload.body.data.objectKey)).exists, false);

    await stopApp();
    await closePostgresPool();
    await identityPool.end();
    identityPool = new pg.Pool({ connectionString, max: 4 });
    repository = new PostgresIdentityRepository(() => identityPool);
    resetStorageServiceForTesting({ provider: 's3', bucket: 'isolated-test-bucket' }, provider);
    await startApp();

    assert.equal((await request('GET', `/storage/download-url/${storageObjectId}`, tokens[studentId])).status, 200);
    assert.equal((await request('GET', `/storage/download-url/${storageObjectId}`, tokens[assignedTeacherId])).status, 200);
    assert.equal((await request('GET', `/storage/download-url/${storageObjectId}`, tokens[unassignedTeacherId])).status, 403);
    assert.ok(db.getStorageObjectById(storageObjectId, orgId) === undefined);
  });

  it('durably records authorized download issuance without signed links or arbitrary query data', async () => {
    const before = await pool.query("SELECT count(*) FROM audit_logs WHERE organization_id=$1 AND action='STORAGE_DOWNLOAD_URL_REQUESTED' AND resource_id=$2", [orgId, storageObjectId]);
    const result = await request('GET', `/storage/download-url/${storageObjectId}?filename=fixture-private-display.pdf`, tokens[studentId]);
    assert.equal(result.status, 200);
    assert.ok(result.body.data.downloadUrl);
    const logs = await pool.query("SELECT * FROM audit_logs WHERE organization_id=$1 AND action='STORAGE_DOWNLOAD_URL_REQUESTED' AND resource_id=$2 ORDER BY timestamp DESC", [orgId, storageObjectId]);
    assert.equal(logs.rowCount, Number(before.rows[0].count) + 1);
    assert.equal(logs.rows[0].user_id, studentId);
    assert.equal(logs.rows[0].resource_type, 'assignment_submission');
    assert.deepEqual(logs.rows[0].details, {});
    assert.doesNotMatch(JSON.stringify(logs.rows), /https:\/\/|X-Amz|fixture-private-display|solution\.pdf/i);
  });

  it('withholds a download URL when the durable issuance audit fails', async () => {
    const before = await pool.query("SELECT count(*) FROM audit_logs WHERE organization_id=$1 AND action='STORAGE_DOWNLOAD_URL_REQUESTED'", [orgId]);
    await pool.query("ALTER TABLE audit_logs ADD CONSTRAINT fixture_download_audit CHECK(action <> 'STORAGE_DOWNLOAD_URL_REQUESTED') NOT VALID");
    try {
      const result = await request('GET', `/storage/download-url/${storageObjectId}`, tokens[studentId]);
      assert.equal(result.status, 500);
      assert.equal(result.body.success, false);
      assert.equal(result.body.error, 'DOWNLOAD_ERROR');
      assert.equal('data' in result.body, false);
      assert.doesNotMatch(JSON.stringify(result.body), /fixture_download_audit|constraint|audit_logs|https:\/\/|X-Amz/i);
      const after = await pool.query("SELECT count(*) FROM audit_logs WHERE organization_id=$1 AND action='STORAGE_DOWNLOAD_URL_REQUESTED'", [orgId]);
      assert.equal(after.rows[0].count, before.rows[0].count);
      const object = await pool.query('SELECT object_key,status FROM storage_objects WHERE id=$1 AND organization_id=$2', [storageObjectId, orgId]);
      assert.equal(object.rows[0].status, 'UPLOADED');
      assert.equal((await provider.headObject(object.rows[0].object_key)).exists, true);
    } finally { await pool.query('ALTER TABLE audit_logs DROP CONSTRAINT fixture_download_audit'); }
  });

  it('marks download URL responses private and noncacheable', async () => {
    const result = await request('GET', `/storage/download-url/${storageObjectId}`, tokens[studentId]);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store, private');
  });

  it('returns safe provider failure responses without recording successful issuance', async () => {
    const before = await pool.query("SELECT count(*) FROM audit_logs WHERE organization_id=$1 AND action='STORAGE_DOWNLOAD_URL_REQUESTED'", [orgId]);
    provider.failNextDownload('fixture provider failure: https://private-bucket.invalid/object?X-Amz-Signature=fixture-private-token');
    const result = await request('GET', `/storage/download-url/${storageObjectId}`, tokens[studentId]);
    assert.equal(result.status, 500);
    assert.equal(result.body.error, 'DOWNLOAD_ERROR');
    assert.equal('data' in result.body, false);
    assert.doesNotMatch(JSON.stringify(result.body), /private-bucket|fixture-private-token|X-Amz|https:\/\//i);
    assert.equal(result.headers.get('cache-control'), 'no-store, private');
    const after = await pool.query("SELECT count(*) FROM audit_logs WHERE organization_id=$1 AND action='STORAGE_DOWNLOAD_URL_REQUESTED'", [orgId]);
    assert.equal(after.rows[0].count, before.rows[0].count);
  });

  it('denied and foreign download requests create no granted-issuance audit', async () => {
    const before = await pool.query("SELECT count(*) FROM audit_logs WHERE action='STORAGE_DOWNLOAD_URL_REQUESTED'");
    for (const [id, status] of [[otherStudentId, 403], [unassignedTeacherId, 403], [foreignUserId, 404]] as const) {
      assert.equal((await request('GET', `/storage/download-url/${storageObjectId}`, tokens[id])).status, status);
    }
    const after = await pool.query("SELECT count(*) FROM audit_logs WHERE action='STORAGE_DOWNLOAD_URL_REQUESTED'");
    assert.equal(after.rows[0].count, before.rows[0].count);
  });

  it('recovers download issuance audit from a new application process', async () => {
    const stored = await pool.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='STORAGE_DOWNLOAD_URL_REQUESTED' ORDER BY id", [orgId, storageObjectId]);
    assert.ok(stored.rows.length > 0);
    await closePostgresPool();
    const script = `import { listAuditLogs } from './server/platform/auditLogPersistence.ts'; import { closePostgresPool } from './src/db/postgres.ts'; const logs=await listAuditLogs(process.env.RTIQA_STORAGE_AUDIT_ORG,200); console.log(JSON.stringify(logs.filter(log=>log.action==='STORAGE_DOWNLOAD_URL_REQUESTED'&&log.resourceId===process.env.RTIQA_STORAGE_AUDIT_OBJECT).map(log=>log.id).sort())); await closePostgresPool();`;
    const child = await runNode(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000, env: { ...process.env, RTIQA_STORAGE_AUDIT_ORG: orgId, RTIQA_STORAGE_AUDIT_OBJECT: storageObjectId } });
    assert.deepEqual(JSON.parse(child.stdout.trim()), stored.rows.map(row => row.id));
  });

  it('serializes deletion behind a submission reference commit without timing sleeps', async () => {
    const upload = await request('POST', '/storage/upload-url', tokens[studentId], {
      resourceType: 'assignment_submission',
      resourceId: otherAssignmentId,
      filename: 'concurrent-answer.pdf',
      contentType: 'application/pdf',
      sizeBytes: 512,
    });
    assert.equal(upload.status, 200, JSON.stringify(upload.body));
    const id = upload.body.data.storageObjectId as string;
    provider.completeUpload(upload.body.data.objectKey, 512, 'application/pdf');
    const finalized = await request('POST', `/storage/finalize/${id}`, tokens[studentId]);
    assert.equal(finalized.status, 200, JSON.stringify(finalized.body));

    const submitClient = await pool.connect();
    let transactionOpen = false;
    try {
      await submitClient.query('BEGIN');
      transactionOpen = true;
      await submitClient.query("SELECT set_config('app.current_tenant_id', $1, true)", [orgId]);
      const locked = await submitClient.query(
        `SELECT id FROM storage_objects
         WHERE id=$1 AND organization_id=$2 AND status='UPLOADED'
         FOR SHARE`,
        [id, orgId],
      );
      assert.equal(locked.rowCount, 1);
      const fileAttachmentUrl = `/api/v1/storage/download-url/${id}`;
      await submitClient.query(
        `INSERT INTO submissions(id,organization_id,assignment_id,student_id,submission_text,file_attachment_url)
         VALUES($1,$2,$3,$4,'Concurrent answer',$5)`,
        [`sub_race_${randomUUID().replaceAll('-', '')}`, orgId, otherAssignmentId, studentId, fileAttachmentUrl],
      );

      const deletion = request('DELETE', `/storage/${id}`, tokens[studentId]);
      let waitingForRowLock = false;
      for (let attempt = 0; attempt < 250; attempt++) {
        const activity = await pool.query(
          `SELECT 1 FROM pg_stat_activity
           WHERE pid <> pg_backend_pid() AND state = 'active'
             AND wait_event_type = 'Lock'
             AND query LIKE '%FROM storage_objects WHERE id = $1%'
             AND query LIKE '%FOR UPDATE%'`,
        );
        if (activity.rowCount) {
          waitingForRowLock = true;
          break;
        }
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      if (!waitingForRowLock) {
        await submitClient.query('ROLLBACK');
        transactionOpen = false;
        await deletion;
        assert.fail('DELETE did not wait for the submission transaction row lock');
      }

      await submitClient.query('COMMIT');
      transactionOpen = false;
      const deleted = await deletion;
      assert.equal(deleted.status, 409, JSON.stringify(deleted.body));
      assert.equal(deleted.body.error, 'STORAGE_OBJECT_IN_USE');
      assert.equal((await pool.query(
        "SELECT 1 FROM storage_objects WHERE id=$1 AND organization_id=$2 AND status='UPLOADED'",
        [id, orgId],
      )).rowCount, 1);
    } finally {
      if (transactionOpen) await submitClient.query('ROLLBACK');
      submitClient.release();
    }
  });

  it('validates submission file references against persistent ownership, resource, and upload status', async () => {
    async function createStorageObject(options: {
      organizationId?: string;
      resourceType?: string;
      resourceId?: string;
      uploadedBy?: string;
      status: 'PENDING' | 'UPLOADED' | 'FAILED' | 'DELETED';
    }): Promise<string> {
      const id = `obj_test_${randomUUID().replaceAll('-', '')}`;
      const organizationId = options.organizationId ?? orgId;
      await pool.query(
        `INSERT INTO storage_objects(
          id,organization_id,object_key,original_filename,content_type,size_bytes,
          resource_type,resource_id,uploaded_by,status,metadata
        ) VALUES($1,$2,$3,'answer.pdf','application/pdf',128,$4,$5,$6,$7,'{}'::jsonb)`,
        [
          id,
          organizationId,
          `${organizationId}/assignment_submission/${options.resourceId ?? assignmentId}/${id}_answer.pdf`,
          options.resourceType ?? 'assignment_submission',
          options.resourceId ?? assignmentId,
          options.uploadedBy ?? studentId,
          options.status,
        ],
      );
      return id;
    }

    async function submit(fileAttachmentUrl?: string, submissionText = 'Answer') {
      return request('POST', `/assignments/${assignmentId}/submit`, tokens[studentId], {
        submissionText,
        ...(fileAttachmentUrl === undefined ? {} : { fileAttachmentUrl }),
      });
    }

    assert.equal((await submit()).status, 200, 'text-only submissions remain valid');
    assert.equal((await submit(`/api/v1/storage/download-url/${storageObjectId}`, '')).status, 200,
      'uploaded file for this student and assignment is valid');
    const emptySubmission = await request('POST', `/assignments/${assignmentId}/submit`, tokens[studentId], {
      submissionText: '  ',
      fileAttachmentUrl: '  ',
    });
    assert.equal(emptySubmission.status, 400);
    assert.equal(emptySubmission.body.error, 'CONTENT_REQUIRED');

    const otherAssignmentObject = await createStorageObject({ status: 'UPLOADED', resourceId: otherAssignmentId });
    const otherStudentObject = await createStorageObject({ status: 'UPLOADED', uploadedBy: otherStudentId });
    const otherTenantObject = await createStorageObject({
      status: 'UPLOADED',
      organizationId: otherOrgId,
      uploadedBy: foreignUserId,
    });
    const wrongResourceTypeObject = await createStorageObject({ status: 'UPLOADED', resourceType: 'curriculum_document' });

    for (const id of [otherAssignmentObject, otherStudentObject, otherTenantObject, wrongResourceTypeObject]) {
      const result = await submit(`/api/v1/storage/download-url/${id}`, '');
      assert.equal(result.status, 400, JSON.stringify(result.body));
      assert.equal(result.body.error, 'INVALID_SUBMISSION_FILE');
    }

    for (const status of ['PENDING', 'FAILED', 'DELETED'] as const) {
      const id = await createStorageObject({ status });
      const result = await submit(`/api/v1/storage/download-url/${id}`, '');
      assert.equal(result.status, 400, `${status}: ${JSON.stringify(result.body)}`);
      assert.equal(result.body.error, 'INVALID_SUBMISSION_FILE');
    }

    for (const malformed of [
      'random-token',
      'https://storage.example.test/file.pdf',
      `/api/v1/storage/download-url/${storageObjectId}?download=1`,
      `/api/v1/storage/download-url/${storageObjectId}/extra`,
      `/api/v1/storage/download-url/obj_missing_${randomUUID().replaceAll('-', '')}`,
    ]) {
      const result = await submit(malformed, '');
      assert.equal(result.status, 400, `${malformed}: ${JSON.stringify(result.body)}`);
      assert.equal(result.body.error, 'INVALID_SUBMISSION_FILE');
    }
    assert.equal((await pool.query(
      'SELECT 1 FROM submissions WHERE assignment_id=$1 AND student_id=$2 AND file_attachment_url=$3',
      [assignmentId, studentId, `/api/v1/storage/download-url/${storageObjectId}`],
    )).rowCount, 1, 'rejected references must not overwrite the valid submission');
  });

  it('accepts persistent library file references without Map data and rejects references from another tenant', async () => {
    async function uploadCurriculumFile(token: string, resourceId: string, filename: string): Promise<string> {
      const upload = await request('POST', '/storage/upload-url', token, {
        resourceType: 'curriculum_document',
        resourceId,
        filename,
        contentType: 'application/pdf',
        sizeBytes: 128,
      });
      assert.equal(upload.status, 200, JSON.stringify(upload.body));
      provider.completeUpload(upload.body.data.objectKey, 128, 'application/pdf');
      const finalized = await request('POST', `/storage/finalize/${upload.body.data.storageObjectId}`, token);
      assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
      return upload.body.data.storageObjectId;
    }

    const localFileId = await uploadCurriculumFile(
      tokens[courseOwnerId],
      `library_resource_${suffix}`,
      'library-resource.pdf',
    );
    assert.ok(db.getStorageObjectById(localFileId, orgId) === undefined);
    assert.equal((await pool.query(
      "SELECT 1 FROM storage_objects WHERE id=$1 AND organization_id=$2 AND status='UPLOADED'",
      [localFileId, orgId],
    )).rowCount, 1);

    const created = await request('POST', '/library/resources', tokens[courseOwnerId], {
      title: 'Persisted library file',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      storageObjectId: localFileId,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.resource.storageObjectId, localFileId);

    const updated = await request('PUT', `/library/resources/${created.body.resource.id}`, tokens[courseOwnerId], {
      storageObjectId: localFileId,
      title: 'Updated persisted library file',
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.resource.storageObjectId, localFileId);

    for (const status of ['PENDING', 'FAILED', 'DELETED'] as const) {
      const incompleteFileId = `obj_library_${status.toLowerCase()}_${randomUUID().replaceAll('-', '')}`;
      await pool.query(
        `INSERT INTO storage_objects(
          id,organization_id,object_key,original_filename,content_type,size_bytes,
          resource_type,resource_id,uploaded_by,status,metadata
        ) VALUES($1,$2,$3,'incomplete.pdf','application/pdf',128,'curriculum_document',$4,$5,$6,'{}'::jsonb)`,
        [
          incompleteFileId,
          orgId,
          `${orgId}/curriculum_document/library_${suffix}/${incompleteFileId}_incomplete.pdf`,
          `library_resource_${suffix}`,
          courseOwnerId,
          status,
        ],
      );

      const incompleteCreate = await request('POST', '/library/resources', tokens[courseOwnerId], {
        title: `Incomplete ${status} library file`,
        resourceType: 'DOCUMENT',
        format: 'pdf',
        storageObjectId: incompleteFileId,
      });
      assert.equal(incompleteCreate.status, 400, `${status} create: ${JSON.stringify(incompleteCreate.body)}`);
      assert.equal(incompleteCreate.body.error, 'INVALID_RESOURCE_REFERENCE');

      const incompleteUpdate = await request('PUT', `/library/resources/${created.body.resource.id}`, tokens[courseOwnerId], {
        storageObjectId: incompleteFileId,
      });
      assert.equal(incompleteUpdate.status, 400, `${status} update: ${JSON.stringify(incompleteUpdate.body)}`);
      assert.equal(incompleteUpdate.body.error, 'INVALID_RESOURCE_REFERENCE');
    }

    const foreignFileId = await uploadCurriculumFile(
      tokens[otherOrgTeacherId],
      `foreign_library_resource_${suffix}`,
      'foreign-library-resource.pdf',
    );
    assert.ok(db.getStorageObjectById(foreignFileId, otherOrgId) === undefined);
    assert.equal((await pool.query(
      "SELECT 1 FROM storage_objects WHERE id=$1 AND organization_id=$2 AND status='UPLOADED'",
      [foreignFileId, otherOrgId],
    )).rowCount, 1);

    const foreignCreate = await request('POST', '/library/resources', tokens[courseOwnerId], {
      title: 'Foreign tenant file',
      resourceType: 'DOCUMENT',
      format: 'pdf',
      storageObjectId: foreignFileId,
    });
    assert.equal(foreignCreate.status, 400);
    assert.equal(foreignCreate.body.error, 'INVALID_RESOURCE_REFERENCE');

    const foreignUpdate = await request('PUT', `/library/resources/${created.body.resource.id}`, tokens[courseOwnerId], {
      storageObjectId: foreignFileId,
    });
    assert.equal(foreignUpdate.status, 400);
    assert.equal(foreignUpdate.body.error, 'INVALID_RESOURCE_REFERENCE');
  });
  it('conditionally finalizes only pending tenant objects and preserves deletion claims', async () => {
    const id = `storage_transition_${suffix}`;
    await storagePersistence.create({ id, organizationId: orgId, objectKey: id,
      originalFilename: 'transition.png', contentType: 'image/png', sizeBytes: 1024,
      resourceType: 'avatar', resourceId: studentId, uploadedBy: studentId, status: 'PENDING' });
    assert.ok(await storagePersistence.update(id, otherOrgId, { status: 'UPLOADED' }, 'PENDING') === undefined);
    const transitions = await Promise.all([
      storagePersistence.update(id, orgId, { status: 'UPLOADED', checksum: 'winner' }, 'PENDING'),
      storagePersistence.update(id, orgId, { status: 'UPLOADED', checksum: 'winner' }, 'PENDING'),
    ]);
    assert.equal(transitions.filter(Boolean).length, 1);
    assert.equal(transitions.find(Boolean)?.status, 'UPLOADED');
    assert.ok(await storagePersistence.update(id, orgId, { status: 'FAILED' }, 'PENDING') === undefined);
    assert.equal((await storagePersistence.getById(id, orgId))?.checksum, 'winner');
    const claim = await storagePersistence.claimForDeletion(id, orgId, () => true);
    assert.equal(claim.status, 'ready');
    assert.ok(await storagePersistence.update(id, orgId, { status: 'UPLOADED' }, 'PENDING') === undefined);
    assert.equal(await storagePersistence.delete(id, orgId), true);
    assert.ok(await storagePersistence.update(id, orgId, { status: 'FAILED' }, 'PENDING') === undefined);
    const stored = await pool.query('SELECT status, deleted_at FROM storage_objects WHERE id=$1', [id]);
    assert.equal(stored.rows[0].status, 'DELETED');
    assert.ok(stored.rows[0].deleted_at);
  });

});
