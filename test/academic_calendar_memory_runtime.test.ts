import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryAcademicRepository } from '../server/platform/memoryAcademicRepository.ts';
import type { AcademicYear, Term } from '../server/platform/types.ts';

const makeRepository = () => {
  const academicYears = new Map<string, AcademicYear>();
  const terms = new Map<string, Term>();
  const enrollmentYears = new Set<string>();
  const courseTerms = new Set<string>();
  const assessmentTerms = new Set<string>();
  let sequence = 0;
  const repository = new MemoryAcademicRepository({
    academicYears, terms,
    gradeLevels: new Map(), classrooms: new Map(), subjects: new Map(),
    newId: prefix => `${prefix}_${++sequence}`,
    hasYearEnrollments: (_org, yearId) => enrollmentYears.has(yearId),
    hasTermCourses: (_org, termId) => courseTerms.has(termId),
    hasTermAssessments: (_org, termId) => assessmentTerms.has(termId),
  });
  return { repository, enrollmentYears, courseTerms, assessmentTerms };
};

test('memory calendar rejects invalid term boundaries without changing the current term', () => {
  const { repository } = makeRepository();
  const organizationId = 'org_calendar_a';
  const year = repository.createAcademicYear({ organizationId, name: 'Year', startDate: '2026-01-01', endDate: '2026-12-31', isCurrent: true });
  const first = repository.createTerm({ organizationId, academicYearId: year.id, name: 'First', startDate: '2026-01-01', endDate: '2026-06-30', isCurrent: true });
  const second = repository.createTerm({ organizationId, academicYearId: year.id, name: 'Second', startDate: '2026-07-01', endDate: '2026-12-31', isCurrent: false });
  assert.throws(() => repository.updateTerm(second.id, organizationId, { startDate: '2027-01-01', isCurrent: true }), /TERM_OUTSIDE_ACADEMIC_YEAR/);
  assert.equal(repository.getTermById(first.id, organizationId)?.isCurrent, true);
  assert.equal(repository.getTermById(second.id, organizationId)?.isCurrent, false);
  assert.throws(() => repository.updateAcademicYear(year.id, organizationId, { endDate: '2026-05-31' }), /YEAR_CONTAINS_TERMS/);
  assert.equal(repository.getAcademicYearById(year.id, organizationId)?.endDate, '2026-12-31');
});

test('memory calendar rejects dependent deletion without modifying referenced records', () => {
  const { repository, enrollmentYears, courseTerms, assessmentTerms } = makeRepository();
  const organizationId = 'org_calendar_a';
  const year = repository.createAcademicYear({ organizationId, name: 'Year', startDate: '2026-01-01', endDate: '2026-12-31', isCurrent: false });
  enrollmentYears.add(year.id);
  assert.throws(() => repository.deleteAcademicYear(year.id, organizationId), /ACADEMIC_YEAR_HAS_ENROLLMENTS/);
  enrollmentYears.delete(year.id);
  const term = repository.createTerm({ organizationId, academicYearId: year.id, name: 'Term', startDate: '2026-01-01', endDate: '2026-06-30', isCurrent: false });
  assert.throws(() => repository.deleteAcademicYear(year.id, organizationId), /ACADEMIC_YEAR_HAS_TERMS/);
  courseTerms.add(term.id);
  assert.throws(() => repository.deleteTerm(term.id, organizationId), /TERM_HAS_COURSES/);
  courseTerms.delete(term.id);
  assessmentTerms.add(term.id);
  assert.throws(() => repository.deleteTerm(term.id, organizationId), /TERM_HAS_ASSESSMENTS/);
  assert.ok(repository.getTermById(term.id, organizationId));
  assessmentTerms.delete(term.id);
  assert.equal(repository.deleteTerm(term.id, organizationId), true);
  assert.equal(repository.deleteAcademicYear(year.id, organizationId), true);
});

test('memory calendar does not allow cross-tenant year references', () => {
  const { repository } = makeRepository();
  const year = repository.createAcademicYear({ organizationId: 'org_a', name: 'Year', startDate: '2026-01-01', endDate: '2026-12-31', isCurrent: false });
  assert.throws(() => repository.createTerm({ organizationId: 'org_b', academicYearId: year.id, name: 'Term', startDate: '2026-02-01', endDate: '2026-04-01', isCurrent: false }), /ACADEMIC_YEAR_NOT_FOUND/);
  assert.equal(repository.getTerms('org_b').length, 0);
});
