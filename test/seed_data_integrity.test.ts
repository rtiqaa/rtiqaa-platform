import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/platform/db.ts';

describe('Seed Data Fidelity and Encapsulation Verification', () => {
  it('loads all core multi-tenant organizations correctly', () => {
    const schoolA = db.getOrganizationById('org_horizon_001');
    const schoolB = db.getOrganizationById('org_elite_002');
    assert.ok(schoolA, 'School A must be present in seeded data');
    assert.ok(schoolB, 'School B must be present in seeded data');
    assert.equal(schoolA.slug, 'horizon');
    assert.equal(schoolB.slug, 'elite');
  });

  it('loads academic years, terms, grade levels, classrooms, and subjects', () => {
    const years = db.getAcademicYears('org_horizon_001');
    const terms = db.getTerms('org_horizon_001');
    const classrooms = db.getClassrooms('org_horizon_001');
    const subjects = db.getSubjects('org_horizon_001');
    const courses = db.getCourses('org_horizon_001');

    assert.ok(years.length > 0, 'Academic years must be populated');
    assert.ok(terms.length >= 2, 'At least 2 terms must be populated');
    assert.ok(classrooms.length >= 2, 'Classrooms must be populated');
    assert.ok(subjects.length >= 3, 'Subjects must be populated');
    assert.ok(courses.length >= 3, 'Courses must be populated');
  });

  it('loads curriculum units and lessons linked to courses', () => {
    const courseId = 'crs_horizon_math_10a';
    const orgId = 'org_horizon_001';
    const units = db.getUnitsByCourse(courseId, orgId);
    const lessons = db.getLessonsByCourse(courseId, orgId);

    assert.ok(units.length >= 2, 'Curriculum units must exist for math 10A');
    assert.ok(lessons.length >= 2, 'Lessons must exist for math 10A');
    assert.ok(lessons.some((l) => l.unitId), 'Lessons must be linked to units');
  });

  it('verifies users and memberships have security credentials seeded', () => {
    const teacher = db.getUserById('usr_horizon_teacher');
    const student = db.getUserById('usr_horizon_s_omar');
    const admin = db.getUserById('usr_horizon_admin');

    assert.ok(teacher && student && admin, 'Seeded users must exist');
    assert.ok(teacher.passwordHash, 'Teacher must have passwordHash');
    assert.ok(student.passwordHash, 'Student must have passwordHash');
    assert.ok(admin.passwordHash, 'Admin must have passwordHash');

    const membership = db.getMembership(student.id, 'org_horizon_001');
    assert.ok(membership, 'Membership must be seeded');
    assert.equal(membership.status, 'ACTIVE');
  });

  it('loads student enrollments, behavior records, and parent links', () => {
    const orgId = 'org_horizon_001';
    const enrollments = db.getStudentEnrollments(orgId);
    const behaviors = db.getStudentBehaviorRecords(orgId);
    const parentLinks = db.getParentStudentLinks(orgId);

    assert.ok(enrollments.length >= 3, 'Student enrollments must be seeded');
    assert.ok(behaviors.length >= 3, 'Student behavior records must be seeded');
    assert.ok(parentLinks.length >= 2, 'Parent student links must be seeded');
  });

  it('loads attendance sessions and records', () => {
    const orgId = 'org_horizon_001';
    const sessions = db.getAttendanceSessions(orgId);
    const records = db.getAttendanceRecords(orgId);

    assert.ok(sessions.length >= 1, 'Attendance sessions must be seeded');
    assert.ok(records.length >= 5, 'Daily and historic attendance records must be seeded');
  });

  it('resets data identically without dropping any records', () => {
    const orgId = 'org_horizon_001';
    const initialCourses = db.getCourses(orgId);
    const initialEnrollments = db.getStudentEnrollments(orgId);

    db.resetData();

    const resetCourses = db.getCourses(orgId);
    const resetEnrollments = db.getStudentEnrollments(orgId);

    assert.equal(resetCourses.length, initialCourses.length);
    assert.equal(resetEnrollments.length, initialEnrollments.length);
  });
});
