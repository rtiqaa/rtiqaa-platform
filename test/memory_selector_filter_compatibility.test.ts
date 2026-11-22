import { it } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/platform/db.ts';

it('ignores unrecognized memory selector filters while enforcing the explicit tenant scope', () => {
  const organizationId = 'org_horizon_001';
  const filters = {
    organizationId: 'org_elite_002', unrecognized: 'ignored',
    studentId: undefined, teacherId: undefined, assessmentId: undefined,
    parentId: undefined, status: undefined, courseId: undefined,
  };
  const selectors = [
    () => db.getTeacherAssignments(organizationId),
    () => db.getStudentEnrollments(organizationId),
    () => db.getParentStudentLinks(organizationId),
    () => db.getStudentBehaviorRecords(organizationId),
    () => db.getAttendanceSessions(organizationId),
    () => db.getAttendanceRecords(organizationId),
    () => db.getAssessments(organizationId),
    () => db.getAssessmentGrades(organizationId),
  ];
  const filtered = [
    () => db.getTeacherAssignments(organizationId, filters),
    () => db.getStudentEnrollments(organizationId, filters),
    () => db.getParentStudentLinks(organizationId, filters),
    () => db.getStudentBehaviorRecords(organizationId, filters),
    () => db.getAttendanceSessions(organizationId, filters),
    () => db.getAttendanceRecords(organizationId, filters),
    () => db.getAssessments(organizationId, filters),
    () => db.getAssessmentGrades(organizationId, filters),
  ];
  for (const [index, select] of selectors.entries()) {
    const expected = select();
    assert.ok(expected.length > 0, `selector ${index} needs seeded records`);
    assert.deepEqual(filtered[index](), expected, `selector ${index} must ignore unrelated keys`);
    assert.ok(expected.every(record => record.organizationId === organizationId));
  }
});
