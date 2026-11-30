import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { identity, type IdentityRepository } from '../server/platform/identity/index.ts';
import { emailService } from '../server/platform/emailService.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Membership lifecycle tests require an isolated loopback test database');
  }
}

for (const backend of ['memory', 'postgres'] as const) {
  describe(`${backend} membership removal and reactivation`, { skip: backend === 'postgres' && !connectionString }, () => {
    let repo: IdentityRepository;
    let pool: pg.Pool | undefined;
    let server: Server;
    let base: string;
    const saved = { NODE_ENV: process.env.NODE_ENV, AUTH_SECRET: process.env.AUTH_SECRET };
    const key = () => randomUUID().replaceAll('-', '');

    before(async () => {
      process.env.NODE_ENV = 'test';
      process.env.AUTH_SECRET = 'membership-lifecycle-isolated-test-secret';
      if (backend === 'postgres') {
        pool = new pg.Pool({ connectionString });
        await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
        for (const file of ['schema.sql', 'migrations/002_universal_identity_and_sis.sql', 'migrations/003_durable_identity.sql']) {
          await pool.query(fs.readFileSync(new URL(`../src/db/${file}`, import.meta.url), 'utf8'));
        }
        repo = new PostgresIdentityRepository(() => pool!);
      } else {
        db.resetData();
        repo = identity;
      }
      const app = await createApp(backend === 'postgres' ? { identityRepository: repo } : {});
      server = await new Promise<Server>(resolve => {
        const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
      });
      base = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;
    });
    after(async () => {
      server?.closeAllConnections();
      if (server) await new Promise<void>(resolve => server.close(() => resolve()));
      await pool?.end();
      await closePostgresPool();
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
    });

    async function fixture() {
      const organization = () => repo.createOrganization({ name: 'Lifecycle school', slug: key(), countryCode: 'SA', timezone: 'Asia/Riyadh', locale: 'ar', isActive: true });
      const org = await organization(), other = await organization();
      const user = await repo.createUser({ email: `${key()}@example.test`, fullName: 'Universal identity', role: 'PENDING', isActive: true, emailVerified: true });
      const member = await repo.addMembership({ userId: user.id, organizationId: org.id, role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: true, teacherSpecialization: 'Old privilege context', studentIdNumber: 'old-number' });
      const otherMember = await repo.addMembership({ userId: user.id, organizationId: other.id, role: 'TEACHER', status: 'ACTIVE', isDefault: false });
      return { org, other, user, member, otherMember, token: generateToken(user, org.id, member.role, member.id, 'ORGANIZATION') };
    }
    async function raw(id: string) {
      return pool
        ? (await pool.query('SELECT id,status,is_default AS "isDefault" FROM organization_memberships WHERE id=$1', [id])).rows[0]
        : (db as any).organizationMemberships.get(id);
    }
    async function request(path: string, token: string, method = 'GET', body?: object) {
      const response = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() };
    }

    it('retains the revoked row and ID, denies stale organization sessions, and preserves global identity', async () => {
      const f = await fixture();
      assert.equal((await request('/dashboard/organization', f.token)).status, 200);
      assert.equal(await repo.removeMembership(f.member.id, f.other.id), false);
      assert.equal((await raw(f.member.id)).status, 'ACTIVE');
      assert.equal(await repo.removeMembership(f.member.id, f.org.id), true);
      const stored = await raw(f.member.id);
      assert.ok(stored, 'revocation must retain the historical membership row');
      assert.equal(stored.id, f.member.id);
      assert.equal(stored.status, 'REVOKED');
      assert.equal(stored.isDefault, false);
      assert.equal(await repo.getMembershipById(f.member.id), undefined);
      assert.equal(await repo.getMembership(f.user.id, f.org.id), undefined);
      assert.ok(!(await repo.getMembershipsByUserId(f.user.id)).some(m => m.id === f.member.id));
      assert.equal(await repo.getUserById(f.user.id, f.org.id), undefined);
      assert.ok(!(await repo.getUsersByOrg(f.org.id)).some(u => u.id === f.user.id));
      assert.equal((await request('/dashboard/organization', f.token)).status, 403);
      const me = await request('/auth/me', f.token);
      assert.equal(me.status, 200);
      assert.equal(me.body.activeContext.type, 'PERSONAL');
      assert.equal((await repo.getUserById(f.user.id))?.id, f.user.id);
      assert.equal((await repo.getMembershipById(f.otherMember.id))?.status, 'ACTIVE');
      assert.equal(await repo.removeMembership(f.member.id, f.org.id), false);
    });

    it('rejects mismatched membership and organization claims across tenants over HTTP', async () => {
      const fixtureData = await fixture();
      const mismatched = generateToken(fixtureData.user, fixtureData.other.id, 'ORG_ADMIN', fixtureData.member.id, 'ORGANIZATION');
      const response = await request('/dashboard/organization', mismatched);
      assert.equal(response.status, 403, JSON.stringify(response.body));
      const identity = await request('/auth/me', mismatched);
      assert.equal(identity.status, 200);
      assert.equal(identity.body.activeContext.type, 'PERSONAL');

      const legitimate = generateToken(fixtureData.user, fixtureData.other.id, fixtureData.otherMember.role, fixtureData.otherMember.id, 'ORGANIZATION');
      const otherResponse = await request('/dashboard/organization', legitimate);
      assert.equal(otherResponse.status, 200, JSON.stringify(otherResponse.body));
      const otherIdentity = await request('/auth/me', legitimate);
      assert.equal(otherIdentity.body.activeContext.organizationId, fixtureData.other.id);
      assert.equal((await request('/dashboard/organization', fixtureData.token)).status, 200);
    });

    it('does not fall back to a different membership after explicit membership revocation', async () => {
      const fixtureData = await fixture();
      await repo.removeMembership(fixtureData.member.id, fixtureData.org.id);
      assert.equal((await request('/dashboard/organization', fixtureData.token)).status, 403);
      const otherToken = generateToken(fixtureData.user, fixtureData.other.id, fixtureData.otherMember.role, fixtureData.otherMember.id, 'ORGANIZATION');
      const valid = await request('/dashboard/organization', otherToken);
      assert.equal(valid.status, 200);
      const me = await request('/auth/me', otherToken);
      assert.equal(me.body.activeContext.organizationId, fixtureData.other.id);
    });

    it('rejects platform SUPER_ADMIN as an institutional membership role at the persistence boundary', async () => {
      const f = await fixture();
      const candidate = await repo.createUser({
        email: `${key()}@example.test`,
        fullName: 'Role boundary candidate',
        role: 'PENDING',
        isActive: true,
      });
      await assert.rejects(
        async () => repo.createUser({
          email: `${key()}@example.test`,
          fullName: 'Invalid tenant platform admin',
          role: 'SUPER_ADMIN',
          organizationId: f.org.id,
          isActive: true,
        }),
        (error: unknown) => (error as { message?: string }).message === 'INVALID_TENANT_ROLE',
      );
      await assert.rejects(
        async () => repo.addMembership({
          userId: candidate.id,
          organizationId: f.org.id,
          role: 'SUPER_ADMIN',
          status: 'ACTIVE',
          isDefault: false,
        }),
        (error: unknown) => (error as { message?: string }).message === 'INVALID_TENANT_ROLE',
      );

      const existing = await repo.addMembership({
        userId: candidate.id,
        organizationId: f.org.id,
        role: 'TEACHER',
        status: 'ACTIVE',
        isDefault: false,
      });
      await assert.rejects(
        async () => repo.updateMembership(existing.id, { role: 'SUPER_ADMIN' }, f.org.id),
        (error: unknown) => (error as { message?: string }).message === 'INVALID_TENANT_ROLE',
      );
      await assert.rejects(
        async () => repo.updateUser(candidate.id, f.org.id, { role: 'SUPER_ADMIN' }),
        (error: unknown) => (error as { message?: string }).message === 'INVALID_TENANT_ROLE',
      );
      assert.equal((await repo.getMembership(candidate.id, f.org.id))?.role, 'TEACHER');
    });

    it('keeps suspension distinct and reuses the revoked row with only newly granted role and context', async () => {
      const f = await fixture();
      await repo.updateMembership(f.member.id, { status: 'SUSPENDED' }, f.org.id);
      assert.equal((await repo.getMembershipById(f.member.id))?.status, 'SUSPENDED');
      assert.equal((await request('/dashboard/organization', f.token)).status, 403);
      await repo.removeMembership(f.member.id, f.org.id);
      assert.equal(await repo.updateMembership(f.member.id, { status: 'ACTIVE' }, f.other.id), undefined);
      assert.equal((await raw(f.member.id)).status, 'REVOKED');
      const revived = await repo.addMembership({ userId: f.user.id, organizationId: f.org.id, role: 'STUDENT', status: 'ACTIVE', isDefault: false });
      assert.equal(revived.id, f.member.id);
      assert.equal(revived.joinedAt, f.member.joinedAt);
      assert.equal(revived.role, 'STUDENT');
      assert.equal(revived.status, 'ACTIVE');
      assert.equal(revived.teacherSpecialization, undefined);
      assert.equal(revived.studentIdNumber, undefined);
      assert.equal((await repo.getMembershipsByUserId(f.user.id)).filter(m => m.organizationId === f.org.id).length, 1);
      // A pre-removal admin token must use the current membership role, not its old claim.
      const me = await request('/auth/me', f.token);
      assert.equal(me.body.activeContext.role, 'STUDENT');
      assert.equal((await request('/users/missing', f.token, 'DELETE')).status, 403);
    });

    it('deleteUser via the existing API revokes only the selected tenant and a legitimate invitation reuses the ID', async () => {
      const f = await fixture();
      const admin = await repo.createUser({ email: `${key()}@example.test`, fullName: 'Tenant admin', role: 'PENDING', isActive: true });
      const adminMember = await repo.addMembership({ userId: admin.id, organizationId: f.org.id, role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: true });
      const adminToken = generateToken(admin, f.org.id, 'ORG_ADMIN', adminMember.id, 'ORGANIZATION');
      assert.equal(await repo.deleteUser(f.user.id, key()), false);
      assert.equal((await request(`/users/${f.user.id}`, adminToken, 'DELETE')).status, 200);
      assert.equal((await raw(f.member.id))?.status, 'REVOKED');
      assert.ok(await repo.getUserById(f.user.id));
      assert.equal((await repo.getMembershipById(f.otherMember.id))?.status, 'ACTIVE');
      assert.equal((await request(`/users/${f.user.id}`, adminToken, 'DELETE')).status, 404);
      const invitation = await repo.createInvitation({ organizationId: f.org.id, email: f.user.email, role: 'TEACHER', inviteCode: key(), createdBy: admin.id, expiresAt: new Date(Date.now() + 60000).toISOString() });
      const joined = await request('/auth/join-school', generateToken(f.user, undefined, 'GUEST', undefined, 'PERSONAL'), 'POST', { inviteCode: invitation.inviteCode });
      assert.equal(joined.status, 200, JSON.stringify(joined.body));
      const restored = await repo.getMembership(f.user.id, f.org.id);
      assert.equal(restored?.id, f.member.id);
      assert.equal(restored?.role, 'TEACHER');
      assert.equal(restored?.teacherSpecialization, undefined);
      assert.equal(restored?.studentIdNumber, undefined);
      assert.equal(await repo.removeMembership(f.otherMember.id, f.org.id), false);
      assert.equal((await repo.getMembershipById(f.otherMember.id))?.status, 'ACTIVE');
    });

    it('keeps at least one active administrator under concurrent member removals', async () => {
      const f = await fixture();
      const secondAdmin = await repo.createUser({
        email: key() + '@example.test', fullName: 'Second administrator', role: 'PENDING', isActive: true,
      });
      const secondMembership = await repo.addMembership({
        userId: secondAdmin.id, organizationId: f.org.id,
        role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: false,
      });
      const secondToken = generateToken(secondAdmin, f.org.id, 'ORG_ADMIN', secondMembership.id, 'ORGANIZATION');

      // Each actor attempts to remove the other at the same time. Only one may win.
      const [first, second] = await Promise.all([
        request('/users/' + secondAdmin.id, f.token, 'DELETE'),
        request('/users/' + f.user.id, secondToken, 'DELETE'),
      ]);
      assert.equal([first.status, second.status].filter(code => code === 200).length, 1);
      assert.equal((await repo.getUsersByOrg(f.org.id, 'ORG_ADMIN')).filter(admin => admin.isActive).length, 1);
      assert.ok(await repo.getUserById(f.user.id));
      assert.ok(await repo.getUserById(secondAdmin.id));
    });

    it('cannot activate unapproved membership or revive a globally inactive identity from the tenant API', async () => {
      const f = await fixture();
      const pendingUser = await repo.createUser({
        email: key() + '@example.test', fullName: 'Pending parent', role: 'PENDING', isActive: true,
      });
      const pendingMembership = await repo.addMembership({
        userId: pendingUser.id, organizationId: f.org.id,
        role: 'PARENT', status: 'PENDING_APPROVAL', isDefault: false,
      });
      const approval = await request('/users/' + pendingUser.id, f.token, 'PUT', { isActive: true });
      assert.equal(approval.status, 409);
      assert.equal(approval.body.error, 'MEMBERSHIP_TRANSITION_REQUIRED');
      assert.equal((await repo.getMembershipById(pendingMembership.id))?.status, 'PENDING_APPROVAL');

      const globalDisabled = await repo.createUser({
        email: key() + '@example.test', fullName: 'Globally disabled', role: 'PENDING', isActive: false,
      });
      await repo.addMembership({
        userId: globalDisabled.id, organizationId: f.org.id,
        role: 'TEACHER', status: 'SUSPENDED', isDefault: false,
      });
      const restore = await request('/users/' + globalDisabled.id, f.token, 'PUT', { isActive: true });
      assert.equal(restore.status, 409);
      assert.equal(restore.body.error, 'GLOBAL_ACCOUNT_INACTIVE');
      const resend = await request('/users/' + globalDisabled.id + '/account-setup', f.token, 'POST');
      assert.equal(resend.status, 409);
      assert.equal(resend.body.error, 'GLOBAL_ACCOUNT_INACTIVE');

      const directory = await request('/users', f.token);
      assert.equal(directory.status, 200);
      const row = directory.body.data.find((user: { id: string }) => user.id === globalDisabled.id);
      assert.equal(row.membershipStatus, 'SUSPENDED');
      assert.equal(row.globalAccountActive, false);
      assert.equal(row.isActive, false);
    });

    it('rejects stale academic fields from an unrelated institutional role', async () => {
      const f = await fixture();
      const email = key() + '@example.test';
      const creation = await request('/users', f.token, 'POST', {
        email, fullName: 'Guardian applicant', role: 'PARENT', studentIdNumber: 'STUDENT-OLD',
      });
      assert.equal(creation.status, 400);
      assert.equal(creation.body.error, 'ROLE_FIELDS_MISMATCH');
      assert.equal(await repo.findUserByEmail(email), undefined);

      const invite = await request('/auth/invitations', f.token, 'POST', {
        email, role: 'PARENT', classroomId: 'classroom-from-stale-form',
      });
      assert.equal(invite.status, 400);
      assert.equal(invite.body.error, 'ROLE_FIELDS_MISMATCH');
    });

    it('role transitions clear stale academic metadata while preserving global credentials', async () => {
      const f = await fixture();
      const teacher = await repo.createUser({
        email: key() + '@example.test', fullName: 'Teacher transitioning to guardian',
        role: 'PENDING', isActive: true,
      });
      await repo.addMembership({
        userId: teacher.id, organizationId: f.org.id, role: 'TEACHER', status: 'ACTIVE',
        isDefault: false, teacherSpecialization: 'Legacy Mathematics', studentIdNumber: 'LEGACY-ID',
      });
      const updated = await request('/users/' + teacher.id, f.token, 'PUT', { role: 'PARENT' });
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      const changed = await repo.getMembership(teacher.id, f.org.id);
      assert.equal(changed?.role, 'PARENT');
      assert.equal(changed?.teacherSpecialization, undefined);
      assert.equal(changed?.studentIdNumber, undefined);
      assert.equal(changed?.classroomId, undefined);
      assert.ok(await repo.getUserById(teacher.id), 'global account must remain available');
    });

    it('rejects student classroom metadata on non-student membership updates', async () => {
      const f = await fixture();
      const teacher = await repo.createUser({
        email: key() + '@example.test', fullName: 'Teacher without student section',
        role: 'PENDING', isActive: true,
      });
      await repo.addMembership({
        userId: teacher.id, organizationId: f.org.id, role: 'TEACHER',
        status: 'ACTIVE', isDefault: false,
      });
      const response = await request('/users/' + teacher.id, f.token, 'PUT', {
        classroomId: 'not-a-student-section',
      });
      assert.equal(response.status, 400, JSON.stringify(response.body));
      assert.equal(response.body.error, 'ROLE_FIELDS_MISMATCH');
      const membership = await repo.getMembership(teacher.id, f.org.id);
      assert.equal(membership?.classroomId, undefined);
      assert.equal(membership?.role, 'TEACHER');
    });

    it('preserves SIS-linked student membership across generic role changes and deletion', async () => {
      const f = await fixture();
      const learner = await repo.createUser({
        email: key() + '@example.test', fullName: 'Linked learner',
        role: 'PENDING', isActive: true,
      });

      // Use a real dossier in both adapters, rather than a made-up profile id.
      let studentProfileId: string;
      if (pool) {
        studentProfileId = 'stp_' + key();
        await pool.query(
          "INSERT INTO student_profiles (id,organization_id,first_name,last_name,full_name,status) VALUES ($1,$2,$3,$4,$5,$6)",
          [studentProfileId, f.org.id, 'Linked', 'Learner', 'Linked Learner', 'ACTIVE'],
        );
      } else {
        studentProfileId = db.createStudentProfile({
          organizationId: f.org.id, firstName: 'Linked', lastName: 'Learner',
          fullName: 'Linked Learner', status: 'ACTIVE',
        }).id;
      }

      const membership = await repo.addMembership({
        userId: learner.id, organizationId: f.org.id,
        role: 'STUDENT', status: 'ACTIVE', isDefault: false,
        studentProfileId,
      });
      const changeRole = await request('/users/' + learner.id, f.token, 'PUT', { role: 'PARENT' });
      assert.equal(changeRole.status, 409);
      assert.equal(changeRole.body.error, 'SIS_LINK_REQUIRES_UNLINK');

      const removal = await request('/users/' + learner.id, f.token, 'DELETE');
      assert.equal(removal.status, 409);
      assert.equal(removal.body.error, 'SIS_LINK_REQUIRES_UNLINK');

      const retained = await repo.getMembership(learner.id, f.org.id);
      assert.equal(retained?.id, membership.id);
      assert.equal(retained?.role, 'STUDENT');
      assert.equal(retained?.status, 'ACTIVE');
      assert.equal(retained?.studentProfileId, studentProfileId);
      assert.ok(await repo.getUserById(learner.id), 'global identity remains untouched');
    });

    it('blocks guardian role changes and removal while parent-child links exist', async () => {
      const f = await fixture();
      const parent = await repo.createUser({
        email: key() + '@example.test', fullName: 'Linked guardian', role: 'PENDING', isActive: true,
      });
      const child = await repo.createUser({
        email: key() + '@example.test', fullName: 'Linked student', role: 'PENDING', isActive: true,
      });
      await repo.addMembership({ userId: parent.id, organizationId: f.org.id, role: 'PARENT', status: 'ACTIVE', isDefault: false });
      await repo.addMembership({ userId: child.id, organizationId: f.org.id, role: 'STUDENT', status: 'ACTIVE', isDefault: false });
      if (pool) {
        await pool.query(
          'INSERT INTO parent_student_links (id,organization_id,parent_id,student_id,relationship,is_emergency_contact) VALUES ($1,$2,$3,$4,$5,$6)',
          ['psl_' + key(), f.org.id, parent.id, child.id, 'GUARDIAN', true],
        );
      } else {
        db.createParentStudentLink({
          organizationId: f.org.id, parentId: parent.id, studentId: child.id,
          relationship: 'GUARDIAN', isEmergencyContact: true,
        });
      }
      const roleChange = await request('/users/' + parent.id, f.token, 'PUT', { role: 'TEACHER' });
      assert.equal(roleChange.status, 409);
      assert.equal(roleChange.body.error, 'PARENT_LINKS_REQUIRE_UNLINK');
      const removal = await request('/users/' + parent.id, f.token, 'DELETE');
      assert.equal(removal.status, 409);
      assert.equal(removal.body.error, 'PARENT_LINKS_REQUIRE_UNLINK');
      assert.equal((await repo.getMembership(parent.id, f.org.id))?.role, 'PARENT');
      assert.ok(await repo.getUserById(parent.id));
    });

    it('blocks teacher role changes and removal while course ownership exists', async () => {
      const f = await fixture();
      const teacher = await repo.createUser({
        email: key() + '@example.test', fullName: 'Course owner', role: 'PENDING', isActive: true,
      });
      await repo.addMembership({ userId: teacher.id, organizationId: f.org.id, role: 'TEACHER', status: 'ACTIVE', isDefault: false });
      const year = await repo.createAcademicYear({
        organizationId: f.org.id, name: 'Academic ' + key(), startDate: '2026-09-01',
        endDate: '2027-06-30', isCurrent: true,
      });
      const term = await repo.createTerm({
        organizationId: f.org.id, academicYearId: year.id, name: 'Term ' + key(),
        startDate: '2026-09-01', endDate: '2026-12-31', isCurrent: true,
      });
      const grade = await repo.createGradeLevel({ organizationId: f.org.id, name: 'Grade ' + key(), sequenceOrder: 1 });
      const classroom = await repo.createClassroom({ organizationId: f.org.id, gradeLevelId: grade.id, name: 'Room ' + key() });
      const subject = await repo.createSubject({ organizationId: f.org.id, name: 'Subject ' + key(), code: key() });
      if (pool) {
        await pool.query(
          'INSERT INTO courses (id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          ['crs_' + key(), f.org.id, subject.id, term.id, teacher.id, classroom.id, 'Assigned course'],
        );
      } else {
        db.createCourse({
          organizationId: f.org.id, subjectId: subject.id, termId: term.id,
          teacherId: teacher.id, classroomId: classroom.id, title: 'Assigned course',
        });
      }
      const roleChange = await request('/users/' + teacher.id, f.token, 'PUT', { role: 'PARENT' });
      assert.equal(roleChange.status, 409);
      assert.equal(roleChange.body.error, 'TEACHER_ASSIGNMENTS_REQUIRE_REASSIGNMENT');
      const removal = await request('/users/' + teacher.id, f.token, 'DELETE');
      assert.equal(removal.status, 409);
      assert.equal(removal.body.error, 'TEACHER_ASSIGNMENTS_REQUIRE_REASSIGNMENT');
      assert.equal((await repo.getMembership(teacher.id, f.org.id))?.role, 'TEACHER');
      assert.ok(await repo.getUserById(teacher.id));
    });

    it('retains historical teacher assignments when access is suspended and blocks role migration', async () => {
      const f = await fixture();
      const teacher = await repo.createUser({
        email: key() + '@example.test', fullName: 'Historically assigned teacher',
        role: 'PENDING', isActive: true,
      });
      await repo.addMembership({
        userId: teacher.id, organizationId: f.org.id,
        role: 'TEACHER', status: 'ACTIVE', isDefault: false,
      });
      const year = await repo.createAcademicYear({
        organizationId: f.org.id, name: 'Year ' + key(),
        startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true,
      });
      const grade = await repo.createGradeLevel({
        organizationId: f.org.id, name: 'Grade ' + key(), sequenceOrder: 1,
      });
      const classroom = await repo.createClassroom({
        organizationId: f.org.id, gradeLevelId: grade.id, name: 'Class ' + key(),
      });
      const subject = await repo.createSubject({
        organizationId: f.org.id, name: 'Subject ' + key(), code: key(),
      });
      if (pool) {
        await pool.query(
          'INSERT INTO teacher_assignments (id,organization_id,teacher_id,subject_id,classroom_id,academic_year_id,role,weekly_hours,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          ['ta_' + key(), f.org.id, teacher.id, subject.id, classroom.id, year.id, 'ASSISTANT_TEACHER', 3, 'INACTIVE'],
        );
      } else {
        db.createTeacherAssignment({
          organizationId: f.org.id, teacherId: teacher.id,
          subjectId: subject.id, classroomId: classroom.id, academicYearId: year.id,
          role: 'ASSISTANT_TEACHER', weeklyHours: 3, status: 'INACTIVE',
        });
      }
      const suspend = await request('/users/' + teacher.id, f.token, 'PUT', { isActive: false });
      assert.equal(suspend.status, 200, JSON.stringify(suspend.body));
      assert.equal((await repo.getMembership(teacher.id, f.org.id))?.status, 'SUSPENDED');
      const transition = await request('/users/' + teacher.id, f.token, 'PUT', { role: 'PARENT' });
      assert.equal(transition.status, 409);
      assert.equal(transition.body.error, 'TEACHER_ASSIGNMENTS_REQUIRE_REASSIGNMENT');
      const removal = await request('/users/' + teacher.id, f.token, 'DELETE');
      assert.equal(removal.status, 409);
      assert.equal(removal.body.error, 'TEACHER_ASSIGNMENTS_REQUIRE_REASSIGNMENT');
    });

    it('does not block an institution role change because of links in a different tenant', async () => {
      const f = await fixture();
      const guardian = await repo.createUser({
        email: key() + '@example.test', fullName: 'Cross-tenant guardian',
        role: 'PENDING', isActive: true,
      });
      const child = await repo.createUser({
        email: key() + '@example.test', fullName: 'Other institution student',
        role: 'PENDING', isActive: true,
      });
      await repo.addMembership({
        userId: guardian.id, organizationId: f.org.id, role: 'PARENT',
        status: 'ACTIVE', isDefault: false,
      });
      await repo.addMembership({
        userId: guardian.id, organizationId: f.other.id, role: 'PARENT',
        status: 'ACTIVE', isDefault: false,
      });
      await repo.addMembership({
        userId: child.id, organizationId: f.other.id, role: 'STUDENT',
        status: 'ACTIVE', isDefault: false,
      });
      if (pool) {
        await pool.query(
          'INSERT INTO parent_student_links (id,organization_id,parent_id,student_id,relationship,is_emergency_contact) VALUES ($1,$2,$3,$4,$5,$6)',
          ['psl_' + key(), f.other.id, guardian.id, child.id, 'GUARDIAN', true],
        );
      } else {
        db.createParentStudentLink({
          organizationId: f.other.id, parentId: guardian.id, studentId: child.id,
          relationship: 'GUARDIAN', isEmergencyContact: true,
        });
      }
      const result = await request('/users/' + guardian.id, f.token, 'PUT', { role: 'TEACHER' });
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal((await repo.getMembership(guardian.id, f.org.id))?.role, 'TEACHER');
      assert.equal((await repo.getMembership(guardian.id, f.other.id))?.role, 'PARENT');
    });

    it('persists tenant membership audit atomically and does not audit rejected changes', async () => {
      const f = await fixture();
      const staff = await repo.createUser({
        email: key() + '@example.test', fullName: 'Audited teacher',
        role: 'PENDING', isActive: true,
      });
      await repo.addMembership({
        userId: staff.id, organizationId: f.org.id, role: 'TEACHER',
        status: 'ACTIVE', isDefault: false,
      });
      const audit = async () => {
        if (pool) {
          const result = await pool.query(
            'SELECT action,resource_id,details FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 ORDER BY timestamp,id',
            [f.org.id, staff.id],
          );
          return result.rows as Array<{ action: string; resource_id: string; details: Record<string, unknown> }>;
        }
        return db.getAuditLogs(f.org.id).filter(log => log.resourceId === staff.id).map(log => ({
          action: log.action, resource_id: log.resourceId, details: log.details || {},
        }));
      };

      const updated = await request('/users/' + staff.id, f.token, 'PUT', {
        teacherSpecialization: 'Sensitive academic details',
      });
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      const afterUpdate = await audit();
      assert.equal(afterUpdate.filter(log => log.action === 'UPDATE_USER').length, 1);
      assert.deepEqual(afterUpdate.find(log => log.action === 'UPDATE_USER')?.details.changedFields, ['teacherSpecialization']);
      assert.equal(JSON.stringify(afterUpdate).includes('Sensitive academic details'), false);

      // The administration API must read from the same persistent backend as
      // the scoped identity transaction, including an injected Postgres repo.
      const visibleAudit = await request('/dashboard/audit-logs', f.token);
      assert.equal(visibleAudit.status, 200, JSON.stringify(visibleAudit.body));
      assert.ok(visibleAudit.body.data.some((entry: { resourceId: string; action: string }) =>
        entry.resourceId === staff.id && entry.action === 'UPDATE_USER'));

      const denied = await request('/users/' + staff.id, f.token, 'PUT', { role: 'SUPER_ADMIN' });
      assert.equal(denied.status, 400);
      assert.equal((await audit()).length, afterUpdate.length, 'failed mutation must not emit a success audit');

      const removal = await request('/users/' + staff.id, f.token, 'DELETE');
      assert.equal(removal.status, 200, JSON.stringify(removal.body));
      const afterRemoval = await audit();
      assert.equal(afterRemoval.filter(log => log.action === 'DELETE_USER').length, 1);
      assert.equal(afterRemoval.find(log => log.action === 'DELETE_USER')?.details.membershipOnly, true);
      assert.ok(await repo.getUserById(staff.id), 'global identity survives tenant removal');
    });

    it('audits account provisioning, inherited-account invitations and setup requests without recording secrets', async () => {
      const f = await fixture();
      const previousSetup = emailService.sendAccountSetupEmail;
      const previousInvite = emailService.sendSchoolInvitationEmail;
      emailService.sendAccountSetupEmail = () => Promise.resolve({ success: false, error: 'TEST_EMAIL_OFFLINE' });
      emailService.sendSchoolInvitationEmail = () => Promise.resolve({ success: false, error: 'TEST_EMAIL_OFFLINE' });
      const eventsFor = async (resourceId: string) => {
        if (pool) {
          const result = await pool.query(
            'SELECT action,resource_id,details FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 ORDER BY timestamp,id',
            [f.org.id, resourceId],
          );
          return result.rows as Array<{ action: string; resource_id: string; details: Record<string, unknown> }>;
        }
        return db.getAuditLogs(f.org.id, 200)
          .filter(row => row.resourceId === resourceId)
          .map(row => ({ action: row.action, resource_id: row.resourceId, details: row.details || {} }));
      };
      try {
        const address = key() + '@example.test';
        const created = await request('/users', f.token, 'POST', {
          email: address, fullName: 'Manual parent member', role: 'PARENT',
        });
        assert.equal(created.status, 200, JSON.stringify(created.body));
        assert.equal(created.body.setupDelivery, 'FAILED');
        const userId = created.body.data.id;
        const createdAudit = await eventsFor(userId);
        assert.equal(createdAudit.filter(row => row.action === 'CREATE_USER').length, 1);
        assert.equal(createdAudit.find(row => row.action === 'CREATE_USER')?.details.source, 'MANUAL');
        assert.equal(JSON.stringify(createdAudit).includes(address), false);

        const resent = await request('/users/' + userId + '/account-setup', f.token, 'POST');
        assert.equal(resent.status, 200, JSON.stringify(resent.body));
        assert.equal(resent.body.data.delivery, 'FAILED');
        const resendAudit = await eventsFor(userId);
        assert.equal(resendAudit.filter(row => row.action === 'RESEND_ACCOUNT_SETUP').length, 1);
        assert.equal(resendAudit.find(row => row.action === 'RESEND_ACCOUNT_SETUP')?.details.event, 'REQUESTED');
        assert.equal(JSON.stringify(resendAudit).includes('TEST_EMAIL_OFFLINE'), false);

        const legacyAccount = await repo.createUser({
          email: key() + '@example.test', fullName: 'Existing global identity',
          role: 'PENDING', isActive: true,
        });
        const invited = await request('/users', f.token, 'POST', {
          email: legacyAccount.email, fullName: 'Existing global identity', role: 'TEACHER',
        });
        assert.equal(invited.status, 202, JSON.stringify(invited.body));
        assert.equal(invited.body.data.status, 'INVITED');
        assert.equal(await repo.getMembership(legacyAccount.id, f.org.id), undefined);
        const existingInvitation = await repo.getInvitationByCode(invited.body.data.inviteCode);
        assert.ok(existingInvitation);
        const inviteAudit = await eventsFor(existingInvitation.id);
        assert.equal(inviteAudit.filter(row => row.action === 'CREATE_INVITATION').length, 1);
        assert.equal(inviteAudit[0].details.existingGlobalAccount, true);
        assert.equal(JSON.stringify(inviteAudit).includes(existingInvitation.inviteCode), false);

        const direct = await request('/auth/invitations', f.token, 'POST', {
          email: key() + '@example.test', role: 'STUDENT',
        });
        assert.equal(direct.status, 200, JSON.stringify(direct.body));
        const directAudit = await eventsFor(direct.body.data.id);
        assert.equal(directAudit.filter(row => row.action === 'CREATE_INVITATION').length, 1);
        assert.equal(directAudit[0].details.source, 'DIRECT');
        assert.equal(JSON.stringify(directAudit).includes(direct.body.data.inviteCode), false);
        const revoke = await request('/auth/invitations/' + direct.body.data.id, f.token, 'DELETE');
        assert.equal(revoke.status, 200, JSON.stringify(revoke.body));
        const afterRevoke = await eventsFor(direct.body.data.id);
        assert.equal(afterRevoke.filter(row => row.action === 'REVOKE_INVITATION').length, 1);
        assert.equal(afterRevoke.find(row => row.action === 'REVOKE_INVITATION')?.details.revoked, true);
        assert.equal(JSON.stringify(afterRevoke).includes(direct.body.data.inviteCode), false);
      } finally {
        emailService.sendAccountSetupEmail = previousSetup;
        emailService.sendSchoolInvitationEmail = previousInvite;
      }
    });

    it('labels bulk-imported users in the persistent audit without exposing row data', async () => {
      const f = await fixture();
      const email = key() + '@example.test';
      const original = emailService.sendAccountSetupEmail;
      emailService.sendAccountSetupEmail = () => Promise.resolve({ success: false, error: 'TEST_EMAIL_OFFLINE' });
      try {
        const response = await request('/users/import-csv', f.token, 'POST', {
          targetRole: 'TEACHER',
          csvContent: 'Name,Email\nAudit Imported Teacher,' + email,
        });
        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.equal(response.body.summary.createdCount, 1);
        const account = await repo.findUserByEmail(email, f.org.id);
        assert.ok(account);
        const entries = pool
          ? (await pool.query(
              "SELECT action,details FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='CREATE_USER'",
              [f.org.id, account.id],
            )).rows
          : db.getAuditLogs(f.org.id, 200).filter(row => row.resourceId === account.id && row.action === 'CREATE_USER');
        assert.equal(entries.length, 1);
        assert.equal(entries[0].details.source, 'CSV');
        assert.equal(JSON.stringify(entries).includes(email), false);
        const attempts = pool
          ? (await pool.query(
              "SELECT details FROM audit_logs WHERE organization_id=$1 AND action='BULK_IMPORT_REQUESTED'",
              [f.org.id],
            )).rows
          : db.getAuditLogs(f.org.id, 200).filter(row => row.action === 'BULK_IMPORT_REQUESTED');
        assert.equal(attempts.length, 1);
        assert.equal(attempts[0].details.requestedRows, 1);
        assert.equal(attempts[0].details.role, 'TEACHER');
        assert.equal(JSON.stringify(attempts).includes(email), false);
      } finally {
        emailService.sendAccountSetupEmail = original;
      }
    });

    it('accepts a new global identity exactly once with durable tenant audit', async () => {
      const f = await fixture();
      const recipient = key() + '@example.test';
      const invitation = await repo.createInvitation({
        organizationId: f.org.id, email: recipient, role: 'STUDENT',
        inviteCode: key(), createdBy: f.user.id,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      const first = await request('/auth/invitations/accept', f.token, 'POST', {
        code: invitation.inviteCode, fullName: 'Accepted learner',
        password: 'ValidPassword2026!',
      });
      assert.equal(first.status, 200, JSON.stringify(first.body));
      const identityId = first.body.user.id;
      assert.equal((await repo.getMembership(identityId, f.org.id))?.role, 'STUDENT');
      assert.equal((await repo.getInvitationByCode(invitation.inviteCode))?.isUsed, true);
      const fetchAudit = async () => pool
        ? (await pool.query(
            "SELECT action,details FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='ACCEPT_INVITATION'",
            [f.org.id, identityId],
          )).rows
        : db.getAuditLogs(f.org.id, 200).filter(row => row.resourceId === identityId && row.action === 'ACCEPT_INVITATION');
      const events = await fetchAudit();
      assert.equal(events.length, 1);
      assert.equal(events[0].details.invitationId, invitation.id);
      assert.equal(events[0].details.role, 'STUDENT');
      assert.equal(JSON.stringify(events).includes(invitation.inviteCode), false);
      assert.equal(JSON.stringify(events).includes(recipient), false);

      const repeated = await request('/auth/invitations/accept', f.token, 'POST', {
        code: invitation.inviteCode, password: 'ValidPassword2026!',
      });
      assert.equal(repeated.status, 400);
      assert.equal((await fetchAudit()).length, 1, 'a used invitation must not create another audit');
    });

    it('joins an existing global identity with one durable audit and no invitation token in details', async () => {
      const f = await fixture();
      const existing = await repo.createUser({
        email: key() + '@example.test', fullName: 'Existing verified learner',
        role: 'PENDING', emailVerified: true, isActive: true,
      });
      const invitation = await repo.createInvitation({
        organizationId: f.org.id, email: existing.email, role: 'TEACHER',
        inviteCode: key(), createdBy: f.user.id,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      const token = generateToken(existing, undefined, 'GUEST', undefined, 'PERSONAL');
      const joined = await request('/auth/join-school', token, 'POST', { inviteCode: invitation.inviteCode });
      assert.equal(joined.status, 200, JSON.stringify(joined.body));
      assert.equal((await repo.getMembership(existing.id, f.org.id))?.role, 'TEACHER');
      const audit = pool
        ? (await pool.query(
            "SELECT action,details FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='JOIN_SCHOOL_INVITATION'",
            [f.org.id, existing.id],
          )).rows
        : db.getAuditLogs(f.org.id, 200).filter(row => row.resourceId === existing.id && row.action === 'JOIN_SCHOOL_INVITATION');
      assert.equal(audit.length, 1);
      assert.equal(audit[0].details.invitationId, invitation.id);
      assert.equal(audit[0].details.role, 'TEACHER');
      assert.equal(JSON.stringify(audit).includes(invitation.inviteCode), false);
      assert.equal(JSON.stringify(audit).includes(existing.email), false);
      const repeated = await request('/auth/join-school', token, 'POST', { inviteCode: invitation.inviteCode });
      assert.equal(repeated.status, 400);
    });

    it('denies existing-identity invitation claim until the recipient mailbox is verified', async () => {
      const f = await fixture();
      const pending = await repo.createUser({
        email: key() + '@example.test', fullName: 'Unverified invitee',
        role: 'PENDING', emailVerified: false, isActive: true,
      });
      const invitation = await repo.createInvitation({
        organizationId: f.org.id, email: pending.email, role: 'PARENT',
        inviteCode: key(), createdBy: f.user.id,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      const token = generateToken(pending, undefined, 'GUEST', undefined, 'PERSONAL');
      const refused = await request('/auth/join-school', token, 'POST', {
        inviteCode: invitation.inviteCode,
      });
      assert.equal(refused.status, 403, JSON.stringify(refused.body));
      assert.equal(refused.body.error, 'EMAIL_VERIFICATION_REQUIRED');
      assert.equal(await repo.getMembership(pending.id, f.org.id), undefined);
      assert.equal((await repo.getInvitationByCode(invitation.inviteCode))?.isUsed, false);

      await repo.updateUser(pending.id, undefined, { emailVerified: true });
      const verified = await repo.getUserById(pending.id);
      assert.ok(verified);
      const verifiedToken = generateToken(verified, undefined, 'GUEST', undefined, 'PERSONAL');
      const joined = await request('/auth/join-school', verifiedToken, 'POST', {
        inviteCode: invitation.inviteCode,
      });
      assert.equal(joined.status, 200, JSON.stringify(joined.body));
      assert.equal((await repo.getMembership(pending.id, f.org.id))?.role, 'PARENT');
      assert.equal((await repo.getInvitationByCode(invitation.inviteCode))?.isUsed, true);
    });

    it('rejects academic metadata belonging to another membership role', async () => {
      const f = await fixture();
      const parent = await repo.createUser({
        email: key() + '@example.test', fullName: 'Guardian metadata protected',
        role: 'PENDING', isActive: true,
      });
      await repo.addMembership({
        userId: parent.id, organizationId: f.org.id,
        role: 'PARENT', status: 'ACTIVE', isDefault: false,
      });
      for (const wrongField of [
        { studentIdNumber: 'INJECTED-STUDENT-ID' },
        { teacherSpecialization: 'INJECTED-SPECIALIZATION' },
        { classroomId: '' },
      ]) {
        const result = await request('/users/' + parent.id, f.token, 'PUT', wrongField);
        assert.equal(result.status, 400, JSON.stringify(result.body));
        assert.equal(result.body.error, 'ROLE_FIELDS_MISMATCH');
      }
      const unchanged = await repo.getMembership(parent.id, f.org.id);
      assert.equal(unchanged?.role, 'PARENT');
      assert.equal(unchanged?.studentIdNumber, undefined);
      assert.equal(unchanged?.teacherSpecialization, undefined);
    });

    it('rejects mixed-role metadata on transition but allows a clean migration', async () => {
      const f = await fixture();
      const teacher = await repo.createUser({
        email: key() + '@example.test', fullName: 'Transition metadata protected',
        role: 'PENDING', isActive: true,
      });
      await repo.addMembership({
        userId: teacher.id, organizationId: f.org.id,
        role: 'TEACHER', status: 'ACTIVE', isDefault: false,
        teacherSpecialization: 'Previous teaching field',
      });
      const rejected = await request('/users/' + teacher.id, f.token, 'PUT', {
        role: 'PARENT', teacherSpecialization: 'Injected teacher field',
      });
      assert.equal(rejected.status, 400, JSON.stringify(rejected.body));
      assert.equal(rejected.body.error, 'ROLE_FIELDS_MISMATCH');
      assert.equal((await repo.getMembership(teacher.id, f.org.id))?.role, 'TEACHER');

      const accepted = await request('/users/' + teacher.id, f.token, 'PUT', { role: 'PARENT' });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
      const changed = await repo.getMembership(teacher.id, f.org.id);
      assert.equal(changed?.role, 'PARENT');
      assert.equal(changed?.teacherSpecialization, undefined);
      assert.equal(changed?.studentIdNumber, undefined);
    });

    it('clears a student membership section when an empty section is submitted', async () => {
      const f = await fixture();
      const learner = await repo.createUser({
        email: key() + '@example.test', fullName: 'Student section edit',
        role: 'PENDING', isActive: true,
      });
      const grade = await repo.createGradeLevel({
        organizationId: f.org.id, name: 'Classroom test ' + key(), sequenceOrder: 1,
      });
      const section = await repo.createClassroom({
        organizationId: f.org.id, gradeLevelId: grade.id, name: 'Section ' + key(),
      });
      await repo.addMembership({
        userId: learner.id, organizationId: f.org.id, role: 'STUDENT',
        status: 'ACTIVE', isDefault: false, classroomId: section.id,
      });

      const changed = await request('/users/' + learner.id, f.token, 'PUT', { classroomId: '' });
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
      const after = await repo.getMembership(learner.id, f.org.id);
      assert.equal(after?.role, 'STUDENT');
      assert.equal(after?.classroomId, undefined);

      // A teacher or guardian cannot use empty section input to bypass the
      // role-owned metadata guard.
      const guardian = await repo.createUser({
        email: key() + '@example.test', fullName: 'Guardian guard',
        role: 'PENDING', isActive: true,
      });
      await repo.addMembership({
        userId: guardian.id, organizationId: f.org.id, role: 'PARENT',
        status: 'ACTIVE', isDefault: false,
      });
      const denied = await request('/users/' + guardian.id, f.token, 'PUT', { classroomId: '' });
      assert.equal(denied.status, 400, JSON.stringify(denied.body));
      assert.equal(denied.body.error, 'ROLE_FIELDS_MISMATCH');
    });

    it('keeps an enrolled student section synchronized with SIS instead of changing it in user management', async () => {
      const f = await fixture();
      const learner = await repo.createUser({
        email: key() + '@example.test', fullName: 'Enrolled learner',
        role: 'PENDING', isActive: true,
      });
      const year = await repo.createAcademicYear({
        organizationId: f.org.id, name: 'Year ' + key(),
        startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true,
      });
      const grade = await repo.createGradeLevel({
        organizationId: f.org.id, name: 'Grade ' + key(), sequenceOrder: 1,
      });
      const classroom = await repo.createClassroom({
        organizationId: f.org.id, gradeLevelId: grade.id, name: 'Section ' + key(),
      });
      await repo.addMembership({
        organizationId: f.org.id, userId: learner.id, role: 'STUDENT',
        classroomId: classroom.id, status: 'ACTIVE', isDefault: false,
      });
      if (pool) {
        await pool.query(
          'INSERT INTO student_enrollments (id,organization_id,student_id,classroom_id,academic_year_id,status) VALUES ($1,$2,$3,$4,$5,$6)',
          ['enr_' + key(), f.org.id, learner.id, classroom.id, year.id, 'ACTIVE'],
        );
      } else {
        db.createStudentEnrollment({
          organizationId: f.org.id, studentId: learner.id,
          classroomId: classroom.id, academicYearId: year.id, status: 'ACTIVE',
        });
      }
      const removedSection = await request('/users/' + learner.id, f.token, 'PUT', { classroomId: '' });
      assert.equal(removedSection.status, 409, JSON.stringify(removedSection.body));
      assert.equal(removedSection.body.error, 'SIS_PLACEMENT_REQUIRES_ENROLLMENT_UPDATE');
      assert.equal((await repo.getMembership(learner.id, f.org.id))?.classroomId, classroom.id);

      const unchangedSection = await request('/users/' + learner.id, f.token, 'PUT', { classroomId: classroom.id });
      assert.equal(unchangedSection.status, 200, JSON.stringify(unchangedSection.body));
      assert.equal((await repo.getMembership(learner.id, f.org.id))?.classroomId, classroom.id);
    });
  });
}
