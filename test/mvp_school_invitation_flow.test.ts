import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { registerSchoolFixture } from './helpers/registerSchool.ts';

describe('MVP school invitation onboarding flow', () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    process.env.NODE_ENV = 'test';
    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;
  });

  after(async () => {
    if (server) {
      if (typeof (server as any).closeAllConnections === 'function') {
        (server as any).closeAllConnections();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool();
  });

  it('admin invites teacher and student, both accept and then sign in with their chosen passwords', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const password = 'FixturePassword2026!';
    const adminEmail = `admin-${suffix}@example.test`;
    const teacherEmail = `teacher-${suffix}@example.test`;
    const studentEmail = `student-${suffix}@example.test`;

    const schoolResponse = await registerSchoolFixture(`${baseUrl}/auth/register-school`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schoolName: 'MVP Invitation School',
        slug: `mvp-invite-${suffix}`,
        adminName: 'MVP Admin',
        adminEmail,
        password,
        countryCode: 'YE',
      }),
    });
    assert.equal(schoolResponse.status, 200);
    const school = await schoolResponse.json();
    assert.equal(school.success, true);
    const adminToken = school.token as string;
    const organizationId = school.organization.id as string;

    const gradeResponse = await fetch(`${baseUrl}/academic/grades`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'الصف الأول الثانوي', sequenceOrder: 10 }),
    });
    assert.equal(gradeResponse.status, 201);
    const grade = await gradeResponse.json();

    const classroomResponse = await fetch(`${baseUrl}/academic/classrooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        gradeLevelId: grade.data.id,
        name: '1-A',
        capacity: 30,
      }),
    });
    assert.equal(classroomResponse.status, 201);
    const classroom = await classroomResponse.json();
    const classroomId = classroom.data.id as string;

    const teacherInviteResponse = await fetch(`${baseUrl}/auth/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        email: teacherEmail,
        fullName: 'MVP Teacher',
        role: 'TEACHER',
        teacherSpecialization: 'Mathematics',
      }),
    });
    assert.equal(teacherInviteResponse.status, 200);
    const teacherInvite = await teacherInviteResponse.json();
    assert.equal(teacherInvite.success, true);
    assert.ok(teacherInvite.data.inviteCode);

    const teacherAcceptResponse = await fetch(`${baseUrl}/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: teacherInvite.data.inviteCode,
        fullName: 'MVP Teacher',
        password,
      }),
    });
    assert.equal(teacherAcceptResponse.status, 200);
    const acceptedTeacher = await teacherAcceptResponse.json();
    assert.equal(acceptedTeacher.success, true);
    assert.equal(acceptedTeacher.user.role, 'TEACHER');
    assert.equal(acceptedTeacher.user.teacherSpecialization, 'Mathematics');
    assert.equal(acceptedTeacher.organization.id, organizationId);

    const teacherLoginResponse = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: teacherEmail, password }),
    });
    assert.equal(teacherLoginResponse.status, 200);
    const teacherLogin = await teacherLoginResponse.json();
    assert.equal(teacherLogin.success, true);
    assert.equal(teacherLogin.user.role, 'TEACHER');
    assert.equal(teacherLogin.organization.id, organizationId);
    assert.equal(teacherLogin.activeContext.type, 'ORGANIZATION');
    assert.equal(teacherLogin.activeContext.role, 'TEACHER');

    const studentInviteResponse = await fetch(`${baseUrl}/auth/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        email: studentEmail,
        fullName: 'MVP Student',
        role: 'STUDENT',
        studentIdNumber: `STD-${suffix}`,
        classroomId,
      }),
    });
    assert.equal(studentInviteResponse.status, 200);
    const studentInvite = await studentInviteResponse.json();
    assert.equal(studentInvite.success, true);
    assert.ok(studentInvite.data.inviteCode);

    const studentAcceptResponse = await fetch(`${baseUrl}/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: studentInvite.data.inviteCode,
        fullName: 'MVP Student',
        password,
      }),
    });
    assert.equal(studentAcceptResponse.status, 200);
    const acceptedStudent = await studentAcceptResponse.json();
    assert.equal(acceptedStudent.success, true);
    assert.equal(acceptedStudent.user.role, 'STUDENT');
    assert.equal(acceptedStudent.user.classroomId, classroomId);
    assert.equal(acceptedStudent.organization.id, organizationId);

    const studentLoginResponse = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: studentEmail, password }),
    });
    assert.equal(studentLoginResponse.status, 200);
    const studentLogin = await studentLoginResponse.json();
    assert.equal(studentLogin.success, true);
    assert.equal(studentLogin.user.role, 'STUDENT');
    assert.equal(studentLogin.organization.id, organizationId);
    assert.equal(studentLogin.activeContext.type, 'ORGANIZATION');
    assert.equal(studentLogin.activeContext.role, 'STUDENT');
    assert.equal(studentLogin.activeContext.classroomId, classroomId);
  });
});
