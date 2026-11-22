import { registerSchoolFixture } from './helpers/registerSchool.ts';
import { before, after, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApp } from '../server';
import { closePostgresPool } from '../src/db/postgres';
import type { AcademicAnalyticsSummary } from '../src/platform/types';

it('dashboard audit activity localizes known platform events in Arabic and English', async () => {
  const { formatDashboardAuditAction } = await import('../src/platform/components/adminDashboardMessages');
  const events: Array<[string, string, string]> = [
    ['CREATE_USER', 'إضافة مستخدم', 'User created'],
    ['ACCEPT_INVITATION', 'قبول دعوة الانضمام', 'Invitation accepted'],
    ['RESEND_ACCOUNT_SETUP', 'إعادة إرسال تعليمات إعداد الحساب', 'Account setup instructions resent'],
    ['CREATE_ATTENDANCE_SESSION', 'إنشاء جلسة حضور', 'Attendance session created'],
    ['RECORD_SESSION_ROLL_CALL', 'تسجيل حضور الطلاب', 'Student roll call recorded'],
    ['DELETE_ATTENDANCE_SESSION', 'حذف جلسة حضور', 'Attendance session deleted'],
    ['CREATE_ASSESSMENT', 'إنشاء تقييم أكاديمي', 'Assessment created'],
    ['UPDATE_ASSESSMENT', 'تحديث تقييم أكاديمي', 'Assessment updated'],
    ['DELETE_ASSESSMENT', 'حذف تقييم أكاديمي', 'Assessment deleted'],
    ['RECORD_ASSESSMENT_GRADES', 'تسجيل درجات التقييم', 'Assessment grades recorded'],
    ['STORAGE_DOWNLOAD_URL_REQUESTED', 'طلب رابط تنزيل ملف', 'File download link requested'],
  ];
  for (const [action, arabic, english] of events) {
    assert.equal(formatDashboardAuditAction(action, 'ar'), arabic, `${action} Arabic label`);
    assert.equal(formatDashboardAuditAction(action, 'en'), english, `${action} English label`);
  }
  assert.equal(formatDashboardAuditAction('UPDATE_ORG_SETTINGS', 'ar'), 'تحديث إعدادات المؤسسة');
  assert.equal(formatDashboardAuditAction('UPDATE_ORG_SETTINGS', 'en'), 'Organization settings updated');
});

const values = new Map<string, string>();
const storage: Storage = {
  get length() { return values.size; },
  clear() { values.clear(); },
  getItem(key) { return values.get(key) ?? null; },
  key(index) { return [...values.keys()][index] ?? null; },
  removeItem(key) { values.delete(key); },
  setItem(key, value) { values.set(key, value); },
};
const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const previousFetch = globalThis.fetch;
const previousNodeEnv = process.env.NODE_ENV;
let server: Server;
let baseUrl: string;
let token: string;
let api: typeof import('../src/platform/services/api').platformApi;

before(async () => {
  process.env.NODE_ENV = 'test';
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  api = (await import('../src/platform/services/api')).platformApi;
  const app = await createApp();
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  globalThis.fetch = (input, init) => previousFetch(
    typeof input === 'string' && input.startsWith('/api/') ? `${baseUrl}${input}` : input, init,
  );
  const response = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ persona: 'admin', tenantSlug: 'horizon' }),
  });
  assert.equal(response.status, 200);
  token = (await response.json()).token;
  api.setToken(token);
  api.setTenantSlug('horizon');
});

after(async () => {
  globalThis.fetch = previousFetch;
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
  server?.closeAllConnections();
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  await closePostgresPool();
});

it('student client uses authenticated live student and academic endpoints', async () => {
  const students = await api.getStudents(new URLSearchParams());
  assert.equal(students.success, true);
  assert.ok(students.data.length > 0);
  assert.ok(students.data.every(student => typeof student.id === 'string'));
  const [classrooms, levels, years] = await Promise.all([
    api.getClassrooms(), api.getGradeLevels(), api.getAcademicYears(),
  ]);
  assert.ok(classrooms.success && levels.success && years.success);
});

it('student client cannot select another tenant with a header', async () => {
  const expected = await api.getStudents(new URLSearchParams());
  api.setTenantSlug('elite');
  try {
    const actual = await api.getStudents(new URLSearchParams());
    assert.deepEqual(actual.data, expected.data);
  }
  finally { api.setTenantSlug('horizon'); }
});

it('student client rejects an absent session rather than bypassing auth', async () => {
  api.setToken(null);
  try { await assert.rejects(api.getStudents(new URLSearchParams())); }
  finally { api.setToken(token); }
});

it('analytics presentation consumes the real server DTO', async () => {
  const response = await api.getAcademicAnalytics();
  assert.equal(response.success, true);
  assert.equal('overallSummary' in response.data, false);
  assert.equal(typeof response.data.evaluatedStudentsCount, 'number');
  assert.equal(typeof response.data.attendanceStudentsCount, 'number');
  assert.ok(response.data.coursePerformance.every(course => typeof course.gradedItemsCount === 'number'));
  const { AcademicAnalyticsContent } = await import('../src/platform/components/AcademicAnalyticsPanel');
  const markup = renderToStaticMarkup(React.createElement(AcademicAnalyticsContent, { analytics: response.data }));
  assert.ok(markup.includes('التحليلات الأكاديمية والدعم المبكر'));
  assert.ok(!markup.includes('undefined'));
});

it('dashboard membership summaries count active members and exclude revoked memberships', async () => {
  const { summarizeActiveMemberships } = await import('../server/platform/routes/dashboardRoutes');
  assert.deepEqual(summarizeActiveMemberships([
    { isActive: true, membershipStatus: 'ACTIVE' },
    { isActive: false, membershipStatus: 'SUSPENDED' },
    { isActive: false, membershipStatus: 'REVOKED' },
  ]), { activeCount: 1, membershipCount: 2 });
});

it('dashboard attendance date follows the institution timezone', async () => {
  const { dateInTimeZone } = await import('../server/platform/routes/dashboardRoutes');
  const instant = new Date('2026-11-20T00:30:00.000Z');
  assert.equal(dateInTimeZone(instant, 'Asia/Aden'), '2026-11-20');
  assert.equal(dateInTimeZone(instant, 'America/Los_Angeles'), '2026-11-19');
});

it('dashboard attendance rate excludes excused records from its denominator', async () => {
  const { summarizeDashboardAttendance } = await import('../server/platform/routes/dashboardRoutes');
  assert.deepEqual(summarizeDashboardAttendance([
    { status: 'PRESENT' }, { status: 'LATE' }, { status: 'ABSENT' }, { status: 'EXCUSED' },
  ]), {
    attendanceRate: 67, attendanceRecordCount: 4, attendanceEligibleRecordCount: 3, presentOrLateRecords: 2,
  });
  assert.deepEqual(summarizeDashboardAttendance([{ status: 'EXCUSED' }]), {
    attendanceRate: null, attendanceRecordCount: 1, attendanceEligibleRecordCount: 0, presentOrLateRecords: 0,
  });
});

it('academic analytics localizes the overview and renders top performers in English', async () => {
  const { AcademicAnalyticsContent } = await import('../src/platform/components/AcademicAnalyticsPanel');
  const analytics: AcademicAnalyticsSummary = {
    averageGpa: 92, totalStudentsCount: 1, evaluatedStudentsCount: 1, attendanceStudentsCount: 1, atRiskCount: 1, topPerformersCount: 1,
    atRiskStudents: [{ studentId: 'risk', studentName: 'Student A', gpaPercent: 62, attendanceRate: 75, reason: 'انخفاض المعدل التراكمي عن الحد الأدنى' }],
    topPerformers: [{ studentId: 'top', studentName: 'Student B', gpaPercent: 95, letterGrade: 'A' }],
    coursePerformance: [],
  };
  const markup = renderToStaticMarkup(React.createElement(AcademicAnalyticsContent, { analytics, locale: 'en' }));
  assert.ok(markup.includes('Academic analytics and early support'));
  assert.ok(markup.includes('Students needing follow-up'));
  assert.ok(markup.includes('Top-performing students'));
  assert.ok(markup.includes('Student B'));
  assert.ok(markup.includes('Achievement is below the defined threshold'));
  assert.ok(!markup.includes('التحليلات الأكاديمية'));
});

it('analytics presents attendance-only follow-up without inventing an achievement score', async () => {
  const { AcademicAnalyticsContent } = await import('../src/platform/components/AcademicAnalyticsPanel');
  const analytics: AcademicAnalyticsSummary = {
    averageGpa: null, totalStudentsCount: 1, evaluatedStudentsCount: 0, attendanceStudentsCount: 1,
    atRiskCount: 1, topPerformersCount: 0,
    atRiskStudents: [{
      studentId: 'attendance-only', studentName: 'Student C', gpaPercent: null,
      attendanceRate: 72, reason: 'انخفاض نسبة الحضور عن الحد المحدد',
    }],
    topPerformers: [], coursePerformance: [],
  };
  const markup = renderToStaticMarkup(React.createElement(AcademicAnalyticsContent, { analytics, locale: 'en' }));
  assert.ok(markup.includes('Student C'));
  assert.ok(markup.includes('No grades'));
  assert.ok(markup.includes('72%'));
  assert.ok(markup.includes('1 cases'));
  assert.ok(!markup.includes('Support needs cannot be estimated'));
  assert.ok(!markup.includes('NaN'));
});

it('analytics explicitly represents unevaluated students and courses without fabricated grades', async () => {
  const { AcademicAnalyticsContent } = await import('../src/platform/components/AcademicAnalyticsPanel');
  const analytics: AcademicAnalyticsSummary = {
    averageGpa: null, totalStudentsCount: 0, evaluatedStudentsCount: 0, attendanceStudentsCount: 0,
    atRiskCount: 0, topPerformersCount: 0, atRiskStudents: [], topPerformers: [],
    coursePerformance: [{ courseId: 'empty', courseTitle: 'Unevaluated course', averageScore: null, gradedItemsCount: 0 }],
  };
  const markup = renderToStaticMarkup(React.createElement(AcademicAnalyticsContent, { analytics }));
  assert.ok(markup.includes('لا توجد درجات'));
  assert.ok(markup.includes('لم يُقيّم بعد'));
  assert.ok(markup.includes('لا يوجد طلاب مسجلون بعد'));
  assert.ok(markup.includes('أضف الطلاب وسجّل تقييماتهم'));
  assert.ok(!markup.includes('المؤشرات مستقرة'));
  assert.ok(!markup.includes('كافة النتائج ومعدلات الحضور ضمن النطاق الطبيعي'));
  assert.ok(!markup.includes('أداء متوسط'));
  assert.ok(markup.includes('85%'));

  const enrolledWithoutGrades = {
    ...analytics,
    totalStudentsCount: 4,
  };
  const ungradedMarkup = renderToStaticMarkup(
    React.createElement(AcademicAnalyticsContent, { analytics: enrolledWithoutGrades })
  );
  assert.ok(ungradedMarkup.includes('لا توجد تقييمات مصححة بعد'));
  assert.ok(ungradedMarkup.includes('لا يمكن تحديد مستوى الدعم'));
  assert.ok(!ungradedMarkup.includes('لا توجد حالات مرصودة بين'));
  assert.ok(!ungradedMarkup.includes('المؤشرات مستقرة'));
});

it('real analytics endpoint returns null, not 85, for a newly registered school', async () => {
  const slug = `contracts-${Date.now()}`;
  const registration = await registerSchoolFixture(`${baseUrl}/api/v1/auth/register-school`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ schoolName: 'Contract Test', slug, adminName: 'Contract Admin',
      adminEmail: `${slug}@example.test`, password: 'ContractFixturePassword2026!', countryCode: 'SA' }),
  });
  assert.equal(registration.status, 200);
  const identity = await registration.json();
  api.setToken(identity.token);
  api.setTenantSlug(slug);
  try {
    const response = await api.getAcademicAnalytics();
    assert.equal(response.data.averageGpa, null);
    assert.equal(response.data.evaluatedStudentsCount, 0);
    assert.equal(response.data.attendanceStudentsCount, 0);
    assert.equal(response.data.atRiskCount, 0);

    const dashboard = await api.getDashboardStats();
    assert.equal(dashboard.success, true);
    assert.equal(dashboard.data.totalStudents, 0);
    assert.equal(dashboard.data.studentMembershipCount, 0);
    assert.equal(dashboard.data.teacherMembershipCount, 0);
    assert.equal(dashboard.data.attendanceRate, null);
    assert.equal(dashboard.data.attendanceRecordCount, 0);
    assert.equal(dashboard.data.attendanceEligibleRecordCount, 0);
    assert.equal(dashboard.data.presentOrLateRecords, 0);
    assert.equal(typeof dashboard.data.timezone, 'string');
    assert.match(dashboard.data.attendanceDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(Date.parse(dashboard.data.generatedAt) > 0);
    const auditLogs = await api.getAuditLogs();
    assert.equal(auditLogs.success, true);
    assert.ok(Array.isArray(auditLogs.data));
  } finally {
    api.setToken(token);
    api.setTenantSlug('horizon');
  }
});
