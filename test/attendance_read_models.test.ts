import assert from 'node:assert/strict';
import { it } from 'node:test';
import { db } from '../server/platform/db.ts';
import type { AttendanceRecord } from '../server/platform/types.ts';

let next = 0;
const student = () => {
  const org = `attendance-read-${++next}`;
  const user = db.createUser({ organizationId: org, fullName: 'Fixture Student',
    email: `${org}@example.test`, role: 'STUDENT', isActive: true });
  return { org, user };
};

it('attendance summary and dossier preserve status counts, rounding, scope and record identity', async () => {
  const { org, user } = student();
  const saved = await db.recordAttendanceBatch(org, ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED', 'ABSENT', 'PRESENT'].map((status, i) => ({
    organizationId: org, classroomId: 'fixture-class', studentId: user.id, recordedBy: 'fixture-teacher',
    date: `2026-01-0${i + 1}`, status: status as AttendanceRecord['status'],
  })));
  await db.recordAttendanceBatch('foreign-attendance', [{ organizationId: 'foreign-attendance',
    classroomId: 'foreign-class', studentId: user.id, recordedBy: 'fixture-teacher', date: '2026-02-01', status: 'ABSENT' }]);
  const summary = db.getAttendanceSummaryForStudent(user.id, org);
  assert.deepEqual({ ...summary, records: summary.records.map(record => record.id) }, {
    studentId: user.id, totalDays: 6, total: 6, presentDays: 2, present: 2, absentDays: 2, absent: 2,
    lateDays: 1, late: 1, excusedDays: 1, excused: 1, attendanceRate: 67,
    records: [...saved].reverse().map(record => record.id),
  });
  assert.strictEqual(summary.records[0], saved[5]);
  assert.deepEqual(db.getStudentDossier(user.id, org)?.attendanceStats, {
    totalDays: 6, presentDays: 2, absentDays: 2, lateDays: 1, excusedDays: 1, attendanceRate: 67,
  });
  assert.equal(db.getStudentDossier(user.id, 'unrelated-school'), null);
});

it('empty attendance retains the existing 100 percent default and complete aliases', () => {
  const { org, user } = student();
  assert.deepEqual(db.getAttendanceSummaryForStudent(user.id, org), {
    studentId: user.id, totalDays: 0, total: 0, presentDays: 0, present: 0, absentDays: 0, absent: 0,
    lateDays: 0, late: 0, excusedDays: 0, excused: 0, attendanceRate: 100, records: [],
  });
  assert.equal(db.getStudentDossier(user.id, org)?.attendanceStats.attendanceRate, 100);
});

it('attendance reads do not change stored records or their dates', async () => {
  const { org, user } = student();
  const records = await db.recordAttendanceBatch(org, [{ organizationId: org, classroomId: 'fixture-class',
    studentId: user.id, recordedBy: 'fixture-teacher', date: '2026-01-01', status: 'ABSENT', notes: 'Synthetic note' }]);
  const before = structuredClone(records);
  assert.equal(db.getAttendanceSummaryForStudent(user.id, org).attendanceRate, 0);
  db.getStudentDossier(user.id, org);
  assert.deepEqual(records, before);
});


it('dashboard attendance rates aggregate by tenant and exclude excused records', async () => {
  const { org, user } = student();
  await db.recordAttendanceBatch(org, [
    { organizationId: org, classroomId: 'fixture-class', studentId: user.id, recordedBy: 'fixture-teacher', date: '2026-03-01', status: 'PRESENT' },
    { organizationId: org, classroomId: 'fixture-class', studentId: user.id, recordedBy: 'fixture-teacher', date: '2026-03-02', status: 'LATE' },
    { organizationId: org, classroomId: 'fixture-class', studentId: user.id, recordedBy: 'fixture-teacher', date: '2026-03-03', status: 'ABSENT' },
    { organizationId: org, classroomId: 'fixture-class', studentId: user.id, recordedBy: 'fixture-teacher', date: '2026-03-04', status: 'EXCUSED' },
  ]);
  const { academicPersistence } = await import('../server/platform/academicPersistence.ts');
  assert.deepEqual(await academicPersistence.getAttendanceRatesForStudents(org, [user.id, 'no-records']), [
    { studentId: user.id, attendanceRecordCount: 4, attendanceRate: 67 },
    { studentId: 'no-records', attendanceRecordCount: 0, attendanceRate: null },
  ]);
  assert.deepEqual(await academicPersistence.getAttendanceRatesForStudents('unrelated-school', [user.id]), [
    { studentId: user.id, attendanceRecordCount: 0, attendanceRate: null },
  ]);
});
