import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  markAcademicDomainLoading,
  selectAcademicDomainSnapshot, storeAcademicDomainSnapshot,
  type AcademicDomainSnapshots, type AcademicDomainStatuses,
} from '../src/platform/pages/academic/academicLoadState.ts';

const statuses = (): AcademicDomainStatuses => ({
  calendar: { loaded: true, loading: true, error: null },
  grades_classrooms: { loaded: true, loading: false, error: null },
  subjects: { loaded: false, loading: false, error: 'old failure' },
  teacher_assignments: { loaded: false, loading: false, error: null },
  student_enrollments: { loaded: false, loading: false, error: null },
  parent_links: { loaded: false, loading: false, error: null },
});

it('keeps pending reads independent while another domain loads', () => {
  const before = statuses();
  const after = markAcademicDomainLoading(before, 'subjects');
  assert.equal(after.calendar.loading, true);
  assert.equal(after.calendar.loaded, true);
  assert.equal(after.subjects.loading, true);
  assert.equal(after.subjects.error, null);
  assert.equal(before.subjects.error, 'old failure');
});

it('does not clear loaded reference data when another domain starts loading', () => {
  const after = markAcademicDomainLoading(statuses(), 'student_enrollments');
  assert.equal(after.grades_classrooms.loaded, true);
  assert.equal(after.student_enrollments.loading, true);
});

it('does not overwrite a calendar snapshot with a late teaching snapshot', () => {
  const first: AcademicDomainSnapshots = storeAcademicDomainSnapshot(
    {}, 'calendar', { years: [{ id: 'year-1', organizationId: 'org',
      name: 'Academic year', startDate: '2026-09-01', endDate: '2027-06-01',
      isCurrent: true }] },
  );
  const second = storeAcademicDomainSnapshot(first, 'teacher_assignments', {
    terms: [{ id: 'term-1', organizationId: 'org', academicYearId: 'year-1',
      name: 'Semester A', startDate: '2026-09-01', endDate: '2027-01-01',
      isCurrent: true }],
  });
  assert.equal(selectAcademicDomainSnapshot(second, 'calendar').years[0].id, 'year-1');
  assert.deepEqual(selectAcademicDomainSnapshot(second, 'calendar').terms, []);
  assert.equal(selectAcademicDomainSnapshot(second, 'teacher_assignments').terms[0].id, 'term-1');
  assert.deepEqual(selectAcademicDomainSnapshot(second, 'teacher_assignments').years, []);
  assert.deepEqual(selectAcademicDomainSnapshot(first, 'teacher_assignments').terms, []);
});

it('replacing one domain snapshot preserves the others and drops obsolete records', () => {
  let snapshots = storeAcademicDomainSnapshot({}, 'subjects', {
    subjects: [{ id: 'old', organizationId: 'org', name: 'Old', code: 'OLD' }],
  });
  snapshots = storeAcademicDomainSnapshot(snapshots, 'calendar', { terms: [] });
  snapshots = storeAcademicDomainSnapshot(snapshots, 'subjects', { subjects: [] });
  assert.deepEqual(selectAcademicDomainSnapshot(snapshots, 'subjects').subjects, []);
  assert.deepEqual(selectAcademicDomainSnapshot(snapshots, 'calendar').terms, []);
});
