import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { generateToken } from '../server/platform/auth.ts';
import { NotificationService } from '../server/platform/notificationService.ts';
import { notificationPersistence } from '../server/platform/notificationPersistence.ts';

describe('Notification Routes Resilience and Context Isolation', () => {
  let server: Server | undefined;
  let baseUrl: string;

  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'notification_resilience_test_secret_32_chars';
    const app = await createApp();

    await new Promise<void>((resolve) => {
      const runningServer = app.listen(0, '127.0.0.1', () => {
        const address = runningServer.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        baseUrl = `http://127.0.0.1:${port}/api/v1`;
        resolve();
      });
      server = runningServer;
    });
  });

  after(async () => {
    const activeServer = server;
    if (activeServer) {
      if (typeof activeServer.closeAllConnections === 'function') {
        activeServer.closeAllConnections();
      }
      await new Promise<void>((resolve, reject) => {
        activeServer.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    }
    await closePostgresPool();
  });

  beforeEach(() => {
    db.resetData();
  });

  const request = async (
    path: string,
    options: { method?: string; headers?: Record<string, string>; body?: unknown } = {}
  ) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  const getAuthHeader = async (email: string, orgSlug = 'horizon') => {
    const loginRes = await request('/auth/login', {
      method: 'POST',
      body: { email, password: 'Password@2026', tenantSlug: orgSlug },
    });
    const token = loginRes.data?.token || loginRes.data?.data?.token;
    return {
      Authorization: `Bearer ${token}`,
      'x-tenant-slug': orgSlug,
    };
  };

  test('Organization-scoped notifications retrieve items and unread count', async () => {
    const headers = await getAuthHeader('admin@horizon.edu.sa');

    await NotificationService.send({
      organizationId: 'org_horizon_001',
      recipientId: 'usr_horizon_admin',
      recipientRole: 'ORG_ADMIN',
      type: 'ANNOUNCEMENT',
      title: 'إشعار مدرسي',
      body: 'محتوى الإشعار المدرسي',
      channels: ['IN_APP'],
    });

    const listRes = await request('/notifications', { headers });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.success, true);
    assert.equal(listRes.data.data.length >= 1, true);

    const countRes = await request('/notifications/unread-count', { headers });
    assert.equal(countRes.status, 200);
    assert.equal(countRes.data.data.unreadCount >= 1, true);

    const readRes = await request(`/notifications/${listRes.data.data[0].id}/read`, {
      method: 'POST',
      headers,
    });
    assert.equal(readRes.status, 200);
  });

  test('Personal/Guest context user without organization receives 403 NO_ORGANIZATION_MEMBERSHIP cleanly without 500 error', async () => {
    const guestUser = db.createUser({
      email: 'guest_user@example.test',
      fullName: 'Personal Guest User',
      role: 'STUDENT',
      isActive: true,
    });
    const personalToken = generateToken(guestUser, undefined, 'STUDENT', undefined, 'PERSONAL');
    const headers = { Authorization: `Bearer ${personalToken}` };

    const listRes = await request('/notifications', { headers });
    assert.equal(listRes.status, 403);
    assert.equal(listRes.data.error, 'NO_ORGANIZATION_MEMBERSHIP');

    const countRes = await request('/notifications/unread-count', { headers });
    assert.equal(countRes.status, 403);
    assert.equal(countRes.data.error, 'NO_ORGANIZATION_MEMBERSHIP');

    const readRes = await request('/notifications/notif_random_id/read', {
      method: 'POST',
      headers,
    });
    assert.equal(readRes.status, 403);
    assert.equal(readRes.data.error, 'NO_ORGANIZATION_MEMBERSHIP');

    const readAllRes = await request('/notifications/read-all', {
      method: 'POST',
      headers,
    });
    assert.equal(readAllRes.status, 403);
    assert.equal(readAllRes.data.error, 'NO_ORGANIZATION_MEMBERSHIP');
  });

  test('Broadcast requires valid organization and rejects unauthenticated/personal contexts', async () => {
    const superAdmin = db.createUser({
      email: 'superadmin_personal@example.test',
      fullName: 'Super Admin Personal',
      role: 'SUPER_ADMIN',
      isActive: true,
    });
    const personalSuperToken = generateToken(superAdmin, undefined, 'SUPER_ADMIN', undefined, 'PERSONAL');

    const res = await request('/notifications/broadcast', {
      method: 'POST',
      headers: { Authorization: `Bearer ${personalSuperToken}` },
      body: {
        title: 'إعلان عام',
        body: 'محتوى الإعلان',
      },
    });

    assert.equal(res.status, 403);
    assert.equal(res.data.error, 'NO_ORGANIZATION_MEMBERSHIP');
  });

  test('onAssignmentCreated notifies students actively enrolled via student_enrollments even if User.classroomId is absent', async () => {
    const orgId = 'org_horizon_001';
    const courses = db.getCourses(orgId);
    assert.ok(courses.length > 0 && courses[0].classroomId, 'At least one course with classroomId must exist in seeded data');
    const course = courses[0];
    const classroomId = course.classroomId;
    assert.ok(classroomId, 'Course must have a defined classroomId');

    // Create a student without legacy classroomId on User record
    const student = db.createUser({
      email: 'enrollment_student@horizon.edu.sa',
      fullName: 'Enrolled Student No Direct ClassroomId',
      role: 'STUDENT',
      organizationId: orgId,
      isActive: true,
    });

    // Create an ACTIVE enrollment in student_enrollments
    db.createStudentEnrollment({
      organizationId: orgId,
      studentId: student.id,
      classroomId,
      academicYearId: 'ay_horizon_2026',
      status: 'ACTIVE',
    });

    await NotificationService.onAssignmentCreated(orgId, course.id, 'واجب الرياضيات التجريبي');

    const studentNotifs = await notificationPersistence.getNotifications(orgId, student.id);
    assert.ok(studentNotifs.length > 0, 'Enrolled student must receive assignment notification');
    const assignmentNotif = studentNotifs.find((n) => n.type === 'ASSIGNMENT_CREATED');
    assert.ok(assignmentNotif, 'Notification of type ASSIGNMENT_CREATED must be delivered');
    assert.ok(assignmentNotif.title.includes(course.title));
  });

  test('onAssignmentCreated does NOT notify students whose enrollment is not ACTIVE', async () => {
    const orgId = 'org_horizon_001';
    const courses = db.getCourses(orgId);
    assert.ok(courses.length > 0 && courses[0].classroomId);
    const course = courses[0];
    const classroomId = course.classroomId;
    assert.ok(classroomId);

    const inactiveStudent = db.createUser({
      email: 'suspended_student@horizon.edu.sa',
      fullName: 'Suspended Student',
      role: 'STUDENT',
      organizationId: orgId,
      isActive: true,
    });

    db.createStudentEnrollment({
      organizationId: orgId,
      studentId: inactiveStudent.id,
      classroomId,
      academicYearId: 'ay_horizon_2026',
      status: 'SUSPENDED',
    });

    await NotificationService.onAssignmentCreated(orgId, course.id, 'واجب الطلاب النشطين فقط');

    const studentNotifs = await notificationPersistence.getNotifications(orgId, inactiveStudent.id);
    const assignmentNotif = studentNotifs.find((n) => n.title.includes('واجب الطلاب النشطين فقط'));
    assert.equal(assignmentNotif, undefined, 'Suspended student must NOT receive assignment notifications');
  });

  test('onAssignmentCreated handles empty classroom without falling back to unrelated users', async () => {
    const orgId = 'org_horizon_001';
    // Create an empty classroom with no enrollments
    const emptyClassroom = db.createClassroom({
      organizationId: orgId,
      gradeLevelId: 'grade_horizon_10',
      name: 'شعبة تجريبية فارغة',
      capacity: 30,
    });

    const emptyCourse = db.createCourse({
      organizationId: orgId,
      subjectId: 'sub_horizon_math',
      classroomId: emptyClassroom.id,
      title: 'مقرر بدون طلاب مسجلين',
      teacherId: 'user_teacher_math',
      termId: 'term_horizon_t1',
    });

    // An unrelated student with legacy classroomId matching another class
    const unrelatedStudent = db.createUser({
      email: 'unrelated_student@horizon.edu.sa',
      fullName: 'Unrelated Student',
      role: 'STUDENT',
      organizationId: orgId,
      classroomId: 'class_horizon_10a',
      isActive: true,
    });

    await NotificationService.onAssignmentCreated(orgId, emptyCourse.id, 'واجب الفصل الفارغ');

    const notifs = await notificationPersistence.getNotifications(orgId, unrelatedStudent.id);
    const found = notifs.find((n) => n.title.includes('مقرر بدون طلاب مسجلين'));
    assert.equal(found, undefined, 'Must not fall back or leak assignment to unrelated students');
  });

  test('broadcast to classroom includes students actively enrolled via student_enrollments', async () => {
    const orgId = 'org_horizon_001';
    const classrooms = db.getClassrooms(orgId);
    assert.ok(classrooms.length > 0);
    const targetClassroom = classrooms[0];

    const student = db.createUser({
      email: 'broadcast_enrolled@horizon.edu.sa',
      fullName: 'Broadcast Enrolled Student',
      role: 'STUDENT',
      organizationId: orgId,
      isActive: true,
    });

    db.createStudentEnrollment({
      organizationId: orgId,
      studentId: student.id,
      classroomId: targetClassroom.id,
      academicYearId: 'ay_horizon_2026',
      status: 'ACTIVE',
    });

    await NotificationService.broadcast({
      organizationId: orgId,
      classroomId: targetClassroom.id,
      targetRole: 'STUDENT',
      title: 'تنبيه صفي مهم',
      body: 'محتوى التنبيه الصفي لجميع طلاب الشعبة',
    });

    const notifs = await notificationPersistence.getNotifications(orgId, student.id);
    assert.ok(notifs.some((n) => n.title === 'تنبيه صفي مهم'));
  });
});
