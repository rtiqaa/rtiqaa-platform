import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('term creation and reassignment hold the academic year reference during the transaction', () => {
  const source = readFileSync('server/platform/academicCalendarPersistence.ts', 'utf8');
  const creation = source.slice(source.indexOf('async createTerm('), source.indexOf('async updateTerm('));
  const reassignment = source.slice(source.indexOf('async updateTerm('), source.indexOf('async deleteTerm('));
  const lockedYearLookup = /SELECT (?:id, )?start_date, end_date FROM academic_years WHERE id = \$1 AND organization_id = \$2 FOR SHARE/;
  assert.match(creation, lockedYearLookup);
  assert.match(reassignment, lockedYearLookup);
  assert.match(creation, /withTenantClient\(data\.organizationId/);
  assert.match(reassignment, /withTenantClient\(organizationId/);
});

it('calendar boundary invariants are enforced within tenant transactions', () => {
  const source = readFileSync('server/platform/academicCalendarPersistence.ts', 'utf8');
  const updateYear = source.slice(source.indexOf('async updateAcademicYear('), source.indexOf('async deleteAcademicYear('));
  const createTerm = source.slice(source.indexOf('async createTerm('), source.indexOf('async updateTerm('));
  const updateTerm = source.slice(source.indexOf('async updateTerm('), source.indexOf('async deleteTerm('));
  assert.match(updateYear, /FOR UPDATE/);
  assert.match(updateYear, /YEAR_CONTAINS_TERMS/);
  assert.match(createTerm, /TERM_OUTSIDE_ACADEMIC_YEAR/);
  assert.match(updateTerm, /TERM_OUTSIDE_ACADEMIC_YEAR/);
  assert.match(updateTerm, /FOR UPDATE/);
});

it('academic calendar routes map transactional validation failures to client errors', () => {
  const years = readFileSync('server/platform/routes/academicYearsRoutes.ts', 'utf8');
  const terms = readFileSync('server/platform/routes/academicTermsRoutes.ts', 'utf8');
  assert.match(years, /YEAR_CONTAINS_TERMS'\) return res\.status\(409\)/);
  assert.match(years, /INVALID_YEAR_DATES'\) return res\.status\(400\)/);
  assert.match(terms, /TERM_OUTSIDE_ACADEMIC_YEAR'\) return res\.status\(409\)/);
  assert.match(terms, /ACADEMIC_YEAR_NOT_FOUND'\) return res\.status\(400\)/);
  assert.match(years, /const \{ name, startDate, endDate, isCurrent \} = req\.body \?\? \{\}/);
});

it('memory calendar validates year and term boundaries before changing current flags', () => {
  const source = readFileSync('server/platform/memoryAcademicRepository.ts', 'utf8');
  const updateYear = source.slice(source.indexOf('  updateAcademicYear('), source.indexOf('  deleteAcademicYear('));
  const createTerm = source.slice(source.indexOf('  createTerm('), source.indexOf('  updateTerm('));
  const updateTerm = source.slice(source.indexOf('  updateTerm('), source.indexOf('  deleteTerm('));
  assert.match(updateYear, /YEAR_CONTAINS_TERMS/);
  assert.ok(updateYear.indexOf('assertYearDates(') < updateYear.indexOf('clearOtherCurrentRecords('));
  assert.ok(createTerm.indexOf('assertTermWithinYear(') < createTerm.indexOf('clearOtherCurrentRecords('));
  assert.ok(updateTerm.indexOf('assertTermWithinYear(') < updateTerm.indexOf('clearOtherCurrentRecords('));
});

it('year deletion rejects linked terms in both adapters and returns HTTP conflict', () => {
  const memory = readFileSync('server/platform/memoryAcademicRepository.ts', 'utf8');
  const postgres = readFileSync('server/platform/academicCalendarPersistence.ts', 'utf8');
  const routes = readFileSync('server/platform/routes/academicYearsRoutes.ts', 'utf8');
  const memoryDelete = memory.slice(memory.indexOf('  deleteAcademicYear('), memory.indexOf('  getTerms('));
  const postgresDelete = postgres.slice(postgres.indexOf('  async deleteAcademicYear('), postgres.indexOf('  async getTerms('));
  assert.match(memoryDelete, /ACADEMIC_YEAR_HAS_TERMS/);
  assert.match(postgresDelete, /FOR UPDATE/);
  assert.match(postgresDelete, /ACADEMIC_YEAR_HAS_TERMS/);
  assert.match(routes, /ACADEMIC_YEAR_HAS_TERMS'\) return res\.status\(409\)/);
});

it('year deletion also protects student enrollment history in both adapters', () => {
  const memory = readFileSync('server/platform/memoryAcademicRepository.ts', 'utf8');
  const facade = readFileSync('server/platform/db.ts', 'utf8');
  const postgres = readFileSync('server/platform/academicCalendarPersistence.ts', 'utf8');
  const route = readFileSync('server/platform/routes/academicYearsRoutes.ts', 'utf8');
  assert.match(memory, /hasYearEnrollments\(organizationId, id\)/);
  assert.match(facade, /hasYearEnrollments: \(organizationId, academicYearId\)/);
  assert.match(postgres, /FROM student_enrollments WHERE academic_year_id = \$1 AND organization_id = \$2/);
  assert.match(route, /ACADEMIC_YEAR_HAS_ENROLLMENTS'\) return res\.status\(409\)/);
});

it('term deletion preserves referenced courses and assessments in both storage adapters', () => {
  const memory = readFileSync('server/platform/memoryAcademicRepository.ts', 'utf8');
  const facade = readFileSync('server/platform/db.ts', 'utf8');
  const postgres = readFileSync('server/platform/academicCalendarPersistence.ts', 'utf8');
  const routes = readFileSync('server/platform/routes/academicTermsRoutes.ts', 'utf8');
  const memoryDelete = memory.slice(memory.indexOf('  deleteTerm('), memory.indexOf('  getGradeLevels('));
  const postgresDelete = postgres.slice(postgres.indexOf('  async deleteTerm('));
  assert.match(memoryDelete, /TERM_HAS_COURSES/);
  assert.match(memoryDelete, /TERM_HAS_ASSESSMENTS/);
  assert.match(facade, /hasTermCourses: \(organizationId, termId\)/);
  assert.match(facade, /hasTermAssessments: \(organizationId, termId\)/);
  assert.match(postgresDelete, /FROM courses WHERE term_id = \$1 AND organization_id = \$2/);
  assert.match(postgresDelete, /FROM assessments WHERE term_id = \$1 AND organization_id = \$2/);
  assert.match(routes, /TERM_HAS_COURSES'\) return res\.status\(409\)/);
  assert.match(routes, /TERM_HAS_ASSESSMENTS'\) return res\.status\(409\)/);
});

it('current-record updates acquire advisory locks before row locks', () => {
  const source = readFileSync('server/platform/academicCalendarPersistence.ts', 'utf8');
  const updateYear = source.slice(source.indexOf('  async updateAcademicYear('), source.indexOf('  async deleteAcademicYear('));
  const updateTerm = source.slice(source.indexOf('  async updateTerm('), source.indexOf('  async deleteTerm('));
  assert.ok(updateYear.indexOf('pg_advisory_xact_lock(') < updateYear.indexOf('FOR UPDATE'));
  assert.ok(updateTerm.indexOf('pg_advisory_xact_lock(') < updateTerm.indexOf('FOR UPDATE'));
});

it('year creation rejects reversed dates before choosing a persistence adapter', () => {
  const source = readFileSync('server/platform/academicCalendarPersistence.ts', 'utf8');
  const creation = source.slice(source.indexOf('  async createAcademicYear('), source.indexOf('  async updateAcademicYear('));
  const validation = creation.indexOf("if (data.startDate > data.endDate) throw new Error('INVALID_YEAR_DATES')");
  assert.ok(validation >= 0);
  assert.ok(validation < creation.indexOf('if (!hasPostgres())'));
});
