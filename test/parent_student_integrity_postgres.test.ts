import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken, type PlatformRequest } from '../server/platform/auth.ts';
import { checkDownloadAuthorization } from '../server/platform/routes/storageRoutes.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { updateStudentBehaviorRecord } from '../server/platform/studentPersistence.ts';
import type { UserRole } from '../server/platform/types.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing parent-student integration tests outside an isolated loopback test database');
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL parent-student link integrity and authorization', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let repository: PostgresIdentityRepository;
  let baseUrl = '';
  const servers: Server[] = [];
  const additionalPools: pg.Pool[] = [];
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    AUTH_SECRET: process.env.AUTH_SECRET,
    DATABASE_URL: process.env.DATABASE_URL,
  };
  const suffix = randomUUID().replaceAll('-', '');
  const orgA = `parent_a_${suffix}`;
  const orgB = `parent_b_${suffix}`;
  const yearA = `year_${suffix}`;
  const gradeA = `grade_${suffix}`;
  const gradeB = `grade_b_${suffix}`;
  const classroomA = `class_${suffix}`;
  const classroomB = `class_b_${suffix}`;
  const subjectA = `subject_${suffix}`;
  const yearB = `year_b_${suffix}`;
  const termA = `term_${suffix}`;
  const courseA = `course_${suffix}`;
  const assignmentA = `assignment_${suffix}`;
  const tokens = new Map<string, string>();
  const ids: Record<string, string> = {};

  const id = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;

  async function addMember(
    label: string,
    baseOrganizationId: string,
    baseRole: string,
    membershipOrganizationId: string,
    membershipRole: string,
    status = 'ACTIVE',
  ) {
    const userId = id(label);
    const membershipId = id('membership');
    await pool.query(
      'INSERT INTO users(id,organization_id,email,full_name,role) VALUES ($1,$2,$3,$4,$5)',
      [userId, baseOrganizationId, `${userId}@example.test`, `Fixture ${label}`, baseRole],
    );
    await pool.query(
      'INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES ($1,$2,$3,$4,$5)',
      [membershipId, userId, membershipOrganizationId, membershipRole, status],
    );
    ids[label] = userId;
    if (status === 'ACTIVE') {
      const user = await repository.getUserById(userId);
      assert.ok(user);
      tokens.set(label, generateToken(user, membershipOrganizationId, membershipRole as UserRole, membershipId, 'ORGANIZATION'));
    }
    return { userId, membershipId };
  }

  async function startApp(repo = repository) {
    const app = await createApp({ identityRepository: repo });
    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  }

  async function request(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    actor: string,
    body?: unknown,
    base = baseUrl,
  ) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokens.get(actor)}`,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'isolated-parent-student-regression-signing-secret';
    process.env.DATABASE_URL = productionTls.connectionString;
    pool = new pg.Pool({ connectionString, max: 5 });
    repository = new PostgresIdentityRepository(() => pool);

    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const relative of [
      '../src/db/schema.sql',
      '../src/db/migrations/002_universal_identity_and_sis.sql',
      '../src/db/migrations/003_durable_identity.sql',
    ]) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    await pool.query("INSERT INTO _schema_migrations(version) VALUES ('001_initial_schema'),('002_universal_identity_and_sis'),('003_durable_identity')");
    await pool.query('INSERT INTO organizations(id,slug,name) VALUES ($1,$2,$3),($4,$5,$6)', [
      orgA, `parent-a-${suffix}`, 'Parent fixture school A',
      orgB, `parent-b-${suffix}`, 'Parent fixture school B',
    ]);
    await pool.query(
      'INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,true)',
      [yearA, orgA, '2026-2027', '2026-09-01', '2027-06-30'],
    );
    await pool.query('INSERT INTO grade_levels(id,organization_id,name) VALUES ($1,$2,$3)', [gradeA, orgA, 'Grade 8']);
    await pool.query(
      'INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)',
      [classroomA, orgA, gradeA, '8-A'],
    );
    await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,false)', [
      yearB, orgA, '2027-2028', '2027-09-01', '2028-06-30',
    ]);
    await pool.query('INSERT INTO grade_levels(id,organization_id,name) VALUES ($1,$2,$3)', [gradeB, orgA, 'Grade 9']);
    await pool.query(
      'INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)',
      [classroomB, orgA, gradeB, '9-A'],
    );
    await pool.query('INSERT INTO subjects(id,organization_id,name,code) VALUES ($1,$2,$3,$4)', [
      subjectA, orgA, 'Fixture subject', `SUB-${suffix.slice(0, 8)}`,
    ]);

    await addMember('adminA', orgA, 'ORG_ADMIN', orgA, 'ORG_ADMIN');
    await addMember('adminB', orgB, 'ORG_ADMIN', orgB, 'ORG_ADMIN');
    await addMember('parentA', orgB, 'STUDENT', orgA, 'PARENT');
    await addMember('studentA', orgB, 'PARENT', orgA, 'STUDENT');
    await addMember('parentB', orgA, 'STUDENT', orgA, 'PARENT');
    await addMember('studentB', orgA, 'PARENT', orgA, 'STUDENT');
    await addMember('foreignParent', orgB, 'PARENT', orgB, 'PARENT');
    await addMember('foreignStudent', orgB, 'STUDENT', orgB, 'STUDENT');
    await addMember('pendingParent', orgA, 'PARENT', orgA, 'PARENT', 'PENDING');
    await addMember('pendingStudent', orgA, 'STUDENT', orgA, 'STUDENT', 'PENDING');
    const teacher = await addMember('teacherA', orgA, 'TEACHER', orgA, 'TEACHER');
    const studentC = await addMember('studentC', orgA, 'STUDENT', orgA, 'STUDENT');
    await addMember('superAdmin', orgA, 'SUPER_ADMIN', orgA, 'SUPER_ADMIN');
    await pool.query('UPDATE organization_memberships SET classroom_id=$2 WHERE organization_id=$1 AND user_id=ANY($3::varchar[])', [
      orgA, classroomA, [ids.studentA, ids.studentB],
    ]);
    await pool.query('UPDATE organization_memberships SET classroom_id=$2 WHERE organization_id=$1 AND user_id=$3', [
      orgA, classroomB, studentC.userId,
    ]);
    await pool.query(
      `INSERT INTO teacher_assignments(id,organization_id,teacher_id,subject_id,classroom_id,academic_year_id,status)
       VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE')`,
      [id('teacher_assignment'), orgA, teacher.userId, subjectA, classroomA, yearA],
    );
    await pool.query('INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date) VALUES ($1,$2,$3,$4,$5,$6)', [
      termA, orgA, yearA, 'Term 1', '2026-09-01', '2027-01-31',
    ]);

    for (const studentId of [ids.studentA, ids.studentB]) {
      await pool.query(
        `INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id,status)
         VALUES ($1,$2,$3,$4,$5,'ACTIVE')`,
        [id('enrollment'), orgA, studentId, classroomA, yearA],
      );
    }
    await pool.query(
      `INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id,status)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE')`,
      [id('enrollment'), orgA, studentC.userId, classroomB, yearB],
    );
    await pool.query(
      `INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title)
       VALUES ($1,$2,$3,$4,$5,$6,'Fixture course')`,
      [courseA, orgA, subjectA, termA, teacher.userId, classroomA],
    );
    await pool.query(
      `INSERT INTO assignments(id,organization_id,course_id,title,description,max_score,due_date)
       VALUES ($1,$2,$3,'Fixture assignment','Durable dossier score',100,'2027-01-10')`,
      [assignmentA, orgA, courseA],
    );
    await pool.query(
      `INSERT INTO submissions(id,organization_id,assignment_id,student_id,score)
       VALUES ($1,$2,$3,$4,80)`,
      [id('submission'), orgA, assignmentA, ids.studentA],
    );
    await pool.query(
      `INSERT INTO attendance_records(id,organization_id,classroom_id,student_id,date,status)
       VALUES ($1,$2,$3,$4,'2026-10-05','PRESENT')`,
      [id('attendance'), orgA, classroomA, ids.studentA],
    );
    baseUrl = await startApp();
  });

  const restoreEnvironment = () => {
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  };

  after(async () => {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool().catch(() => {});
    for (const extraPool of additionalPools) await extraPool.end();
    await pool?.end();

    restoreEnvironment();

    await productionTls?.close();
    if (originalPostgresCa === undefined) Reflect.deleteProperty(process.env, "POSTGRES_CA_CERT");
    else process.env.POSTGRES_CA_CERT = originalPostgresCa;
  });

  it('validates active memberships atomically, isolates reads, preserves duplicates, and revokes access on delete', async () => {
    const linkInput = {
      parentId: ids.parentA,
      studentId: ids.studentA,
      relationship: 'FATHER',
      isEmergencyContact: true,
    };
    const created = await request('POST', '/academic/parent-links', 'adminA', linkInput);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const linkId = created.body.data.id as string;

    const stored = await pool.query(
      'SELECT organization_id,parent_id,student_id,relationship,is_emergency_contact FROM parent_student_links WHERE id=$1',
      [linkId],
    );
    assert.deepEqual(stored.rows[0], {
      organization_id: orgA,
      parent_id: ids.parentA,
      student_id: ids.studentA,
      relationship: 'FATHER',
      is_emergency_contact: true,
    });

    const duplicate = await request('POST', '/academic/parent-links', 'adminA', {
      ...linkInput,
      relationship: 'MOTHER',
      isEmergencyContact: false,
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error, 'DUPLICATE_PARENT_STUDENT_LINK');
    assert.equal((await pool.query('SELECT relationship,is_emergency_contact FROM parent_student_links WHERE id=$1', [linkId])).rows[0].relationship, 'FATHER');
    assert.equal((await pool.query('SELECT is_emergency_contact FROM parent_student_links WHERE id=$1', [linkId])).rows[0].is_emergency_contact, true);

    const foreignParent = await request('POST', '/academic/parent-links', 'adminA', {
      ...linkInput, parentId: ids.foreignParent,
    });
    assert.equal(foreignParent.status, 400);
    assert.equal(foreignParent.body.error, 'INVALID_PARENT_MEMBERSHIP');

    const foreignStudent = await request('POST', '/academic/parent-links', 'adminA', {
      ...linkInput, studentId: ids.foreignStudent,
    });
    assert.equal(foreignStudent.status, 400);
    assert.equal(foreignStudent.body.error, 'INVALID_STUDENT_MEMBERSHIP');

    const inactiveParent = await request('POST', '/academic/parent-links', 'adminA', {
      ...linkInput, parentId: ids.pendingParent,
    });
    assert.equal(inactiveParent.status, 400);
    assert.equal(inactiveParent.body.error, 'INVALID_PARENT_MEMBERSHIP');

    const secondLink = await request('POST', '/academic/parent-links', 'adminA', {
      ...linkInput, parentId: ids.parentB, studentId: ids.studentB,
    });
    assert.equal(secondLink.status, 201, JSON.stringify(secondLink.body));

    assert.equal((await request('GET', `/students/${ids.studentA}`, 'studentA')).status, 200);
    assert.equal((await request('GET', `/students/${ids.studentB}`, 'studentA')).status, 403);
    assert.equal((await request('GET', `/students/${ids.studentA}`, 'teacherA')).status, 200);
    assert.equal((await request('GET', `/students/${ids.studentC}`, 'teacherA')).status, 403);
    assert.equal((await request('GET', `/students/${ids.studentC}`, 'adminA')).status, 200);
    assert.equal((await request('GET', `/students/${ids.studentC}`, 'superAdmin')).status, 200);
    const teacherDirectory = await request('GET', '/students', 'teacherA');
    assert.equal(teacherDirectory.status, 200, JSON.stringify(teacherDirectory.body));
    assert.deepEqual(
      teacherDirectory.body.data.map((student: { id: string }) => student.id).sort(),
      [ids.studentA, ids.studentB].sort(),
    );
    const unavailableRepository = Object.create(repository) as PostgresIdentityRepository;
    unavailableRepository.transaction = async () => {
      throw new Error('simulated PostgreSQL outage');
    };
    const unavailableBase = await startApp(unavailableRepository);
    assert.equal(
      (await request('GET', `/students/${ids.studentA}/dossier`, 'parentA', undefined, unavailableBase)).status,
      500,
    );

    const behavior = await request('POST', `/students/${ids.studentA}/behavior`, 'adminA', {
      type: 'MERIT',
      title: 'Fixture merit',
      description: 'Persisted behavior record',
      points: 7,
      incidentDate: '2026-10-05',
    });
    assert.equal(behavior.status, 201, JSON.stringify(behavior.body));
    const behaviorId = behavior.body.data.id as string;
    const storedBehavior = await pool.query(
      'SELECT organization_id,student_id,points,incident_date::text FROM student_behavior_records WHERE id=$1',
      [behaviorId],
    );
    assert.deepEqual(storedBehavior.rows[0], {
      organization_id: orgA,
      student_id: ids.studentA,
      points: 7,
      incident_date: '2026-10-05',
    });
    const crossTenantBehavior = await request('GET', `/students/${ids.studentA}/behavior`, 'adminB');
    assert.equal(crossTenantBehavior.status, 404);
    const foreignStudentBehavior = await request('POST', `/students/${ids.foreignStudent}/behavior`, 'adminA', {
      type: 'MERIT', title: 'Invalid tenant', description: 'Must not be stored', points: 1,
    });
    assert.equal(foreignStudentBehavior.status, 400);
    assert.equal(foreignStudentBehavior.body.error, 'INVALID_STUDENT_MEMBERSHIP');
    const inactiveStudentBehavior = await request('POST', `/students/${ids.pendingStudent}/behavior`, 'adminA', {
      type: 'MERIT', title: 'Inactive student', description: 'Must not be stored', points: 1,
    });
    assert.equal(inactiveStudentBehavior.status, 400);
    assert.equal(inactiveStudentBehavior.body.error, 'INVALID_STUDENT_MEMBERSHIP');
    const studentWrite = await request('POST', `/students/${ids.studentA}/behavior`, 'studentA', {
      type: 'MERIT', title: 'Unauthorized', description: 'Must not be stored', points: 1,
    });
    assert.equal(studentWrite.status, 403);

    const updateClients = await Promise.all([pool.connect(), pool.connect()]);
    try {
      await Promise.all(updateClients.map(async (client) => {
        await client.query('BEGIN');
        await client.query(
          "SELECT set_config('app.current_tenant_id',$1,true),set_config('app.current_user_id',$2,true)",
          [orgA, ids.adminA],
        );
      }));
      // FOR UPDATE serializes the initial reads. Do not barrier-wait for both
      // reads: the second cannot finish until the first transaction commits.
      const concurrentUpdates = await Promise.all(
        updateClients.map(async (client, index) => {
          const updated = await updateStudentBehaviorRecord(client, orgA, behaviorId,
            index === 0 ? { status: 'UNDER_REVIEW' } : { actionTaken: 'Concurrent action update' });
          await client.query('COMMIT');
          return updated;
        }),
      );
      assert.ok(concurrentUpdates.every(Boolean));
    } finally {
      await Promise.all(updateClients.map(async (client) => {
        await client.query('ROLLBACK').catch(() => {});
        client.release();
      }));
    }
    const concurrentlyStoredBehavior = await pool.query(
      'SELECT status,action_taken FROM student_behavior_records WHERE id=$1 AND organization_id=$2',
      [behaviorId, orgA],
    );
    assert.deepEqual(concurrentlyStoredBehavior.rows[0], {
      status: 'UNDER_REVIEW',
      action_taken: 'Concurrent action update',
    });

    const restartedPool = new pg.Pool({ connectionString, max: 5 });
    additionalPools.push(restartedPool);
    const restartedBase = await startApp(new PostgresIdentityRepository(() => restartedPool));
    const durableBehavior = await request('GET', `/students/${ids.studentA}/behavior`, 'parentA', undefined, restartedBase);
    assert.equal(durableBehavior.status, 200, JSON.stringify(durableBehavior.body));
    assert.deepEqual(durableBehavior.body.data.map((record: { id: string }) => record.id), [behaviorId]);
    const updateBehavior = await request('PUT', `/students/behavior/${behaviorId}`, 'adminA', {
      status: 'RESOLVED', actionTaken: 'Verified durable action',
    }, restartedBase);
    assert.equal(updateBehavior.status, 200, JSON.stringify(updateBehavior.body));
    assert.equal(updateBehavior.body.data.status, 'RESOLVED');
    assert.equal((await pool.query(
      'SELECT status,action_taken FROM student_behavior_records WHERE id=$1 AND organization_id=$2',
      [behaviorId, orgA],
    )).rows[0].action_taken, 'Verified durable action');
    const durableDossier = await request('GET', `/students/${ids.studentA}/dossier`, 'parentA', undefined, restartedBase);
    assert.equal(durableDossier.status, 200, JSON.stringify(durableDossier.body));
    assert.equal(durableDossier.body.data.behaviorPointsTotal, 7);
    assert.deepEqual(durableDossier.body.data.behaviorRecords.map((record: { id: string }) => record.id), [behaviorId]);
    assert.deepEqual(durableDossier.body.data.attendanceStats, {
      totalDays: 1, presentDays: 1, absentDays: 0, lateDays: 0, excusedDays: 0, attendanceRate: 100,
    });
    assert.deepEqual(durableDossier.body.data.academicStats, {
      enrolledCoursesCount: 1, submissionsCount: 1, averageScore: 80,
    });
    const directory = await request('GET', '/students', 'adminA', undefined, restartedBase);
    assert.equal(directory.status, 200, JSON.stringify(directory.body));
    assert.equal(directory.body.data.find((record: { id: string }) => record.id === ids.studentA).behaviorPoints, 7);
    const parentDashboard = await request('GET', '/dashboard/stats', 'parentA', undefined, restartedBase);
    assert.equal(parentDashboard.status, 200, JSON.stringify(parentDashboard.body));
    assert.equal(parentDashboard.body.data.childrenSummaries.find(
      (summary: { studentId: string }) => summary.studentId === ids.studentA,
    ).behaviorPoints, 7);

    // A student's institutional role must never expose another student's family links.
    for (const path of [
      '/academic/parent-links',
      `/academic/parent-links?studentId=${ids.studentA}`,
    ]) {
      const ownLinks = await request('GET', path, 'studentA');
      assert.equal(ownLinks.status, 200, JSON.stringify(ownLinks.body));
      assert.deepEqual(ownLinks.body.data.map((link: { studentId: string }) => link.studentId), [ids.studentA]);
    }
    const studentOverride = await request('GET', `/academic/parent-links?studentId=${ids.studentB}`, 'studentA');
    assert.equal(studentOverride.status, 403, JSON.stringify(studentOverride.body));
    assert.equal(studentOverride.body.error, 'FORBIDDEN');
    assert.equal(studentOverride.body.data, undefined);

    for (const path of [
      '/academic/parent-links',
      `/academic/parent-links?parentId=${ids.parentA}`,
    ]) {
      const ownLinks = await request('GET', path, 'parentA');
      assert.equal(ownLinks.status, 200, JSON.stringify(ownLinks.body));
      assert.deepEqual(ownLinks.body.data.map((link: { parentId: string }) => link.parentId), [ids.parentA]);
    }
    const parentOverride = await request('GET', `/academic/parent-links?parentId=${ids.parentB}`, 'parentA');
    assert.equal(parentOverride.status, 403, JSON.stringify(parentOverride.body));
    assert.equal(parentOverride.body.error, 'FORBIDDEN');
    assert.equal(parentOverride.body.data, undefined);

    await pool.query(
      `INSERT INTO parent_student_links(id,organization_id,parent_id,student_id,relationship,is_emergency_contact)
       VALUES ($1,$2,$3,$4,'FATHER',true)`,
      [id('stale_link'), orgA, ids.parentA, ids.pendingStudent],
    );

    const parentLinks = await request('GET', '/academic/parent-links', 'parentA');
    assert.equal(parentLinks.status, 200);
    assert.deepEqual(parentLinks.body.data.map((link: { studentId: string }) => link.studentId), [ids.studentA]);

    const enrollments = await request('GET', '/academic/enrollments', 'parentA');
    assert.equal(enrollments.status, 200, JSON.stringify(enrollments.body));
    assert.deepEqual(enrollments.body.data.map((enrollment: { studentId: string }) => enrollment.studentId), [ids.studentA]);

    const unrelatedEnrollment = await request('GET', `/academic/enrollments?studentId=${ids.studentB}`, 'parentA');
    assert.equal(unrelatedEnrollment.status, 403);
    const dossier = await request('GET', `/students/${ids.studentA}/dossier`, 'parentA');
    assert.equal(dossier.status, 200, JSON.stringify(dossier.body));
    const unrelatedDossier = await request('GET', `/students/${ids.studentB}/dossier`, 'parentA');
    assert.equal(unrelatedDossier.status, 403);
    assert.equal((await request('GET', `/students/${ids.studentA}/dossier`, 'foreignParent')).status, 403);
    assert.equal((await request('GET', `/students/${ids.studentA}/behavior`, 'parentA')).status, 200);
    assert.equal((await request('GET', `/students/${ids.studentB}/behavior`, 'parentA')).status, 403);

    const wrongTenantDelete = await request('DELETE', `/academic/parent-links/${linkId}`, 'adminB');
    assert.equal(wrongTenantDelete.status, 404);
    assert.equal((await pool.query('SELECT id FROM parent_student_links WHERE id=$1', [linkId])).rowCount, 1);

    const deleted = await request('DELETE', `/academic/parent-links/${linkId}`, 'adminA');
    assert.equal(deleted.status, 200);
    assert.equal((await pool.query('SELECT id FROM parent_student_links WHERE id=$1', [linkId])).rowCount, 0);
    assert.deepEqual((await request('GET', '/academic/enrollments', 'parentA')).body.data, []);
    assert.equal((await request('GET', `/academic/enrollments?studentId=${ids.studentA}`, 'parentA')).status, 403);
    assert.equal((await request('GET', `/students/${ids.studentA}/dossier`, 'parentA')).status, 403);
    assert.equal((await request('GET', `/students/${ids.studentA}/behavior`, 'parentA')).status, 403);
  });

  it('revokes a parent uploader access to student documents after deleting the family link', async () => {
    const parent = await addMember('documentParent', orgB, 'STUDENT', orgA, 'PARENT');
    const student = await addMember('documentStudent', orgB, 'PARENT', orgA, 'STUDENT');
    const created = await request('POST', '/academic/parent-links', 'adminA', {
      parentId: parent.userId, studentId: student.userId, relationship: 'GUARDIAN',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const parentRequest = {
      user: { id: parent.userId, role: 'STUDENT' },
      organization: { id: orgA },
      activeContext: { type: 'ORGANIZATION', organizationId: orgA, role: 'PARENT' },
      membership: { userId: parent.userId, organizationId: orgA, role: 'PARENT', status: 'ACTIVE' },
    } as unknown as PlatformRequest;
    const document = {
      organizationId: orgA, resourceType: 'student_document',
      resourceId: student.userId, uploadedBy: parent.userId,
    };
    assert.equal((await checkDownloadAuthorization(parentRequest, document)).allowed, true);
    assert.equal((await request('DELETE', `/academic/parent-links/${created.body.data.id}`, 'adminA')).status, 200);
    assert.equal((await checkDownloadAuthorization(parentRequest, document)).allowed, false);
  });

});
