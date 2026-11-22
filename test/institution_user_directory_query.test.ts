import { it } from 'node:test';
import assert from 'node:assert/strict';
import { parseInstitutionUserDirectoryQuery } from '../server/platform/routes/institutionUserDirectoryQuery.ts';

it('normalizes institutional directory filters while preserving default pagination behavior', () => {
  assert.deepEqual(parseInstitutionUserDirectoryQuery({}), {
    ok: true, role: undefined, classroomId: undefined, search: undefined,
    paginationRequested: false, page: 1, pageSize: 25,
  });
  assert.deepEqual(parseInstitutionUserDirectoryQuery({
    role: ' STUDENT ', classroomId: ' class-a ', search: '  RANIA@EXAMPLE.ORG  ',
    page: '2', pageSize: '50',
  }), {
    ok: true, role: 'STUDENT', classroomId: 'class-a', search: 'rania@example.org',
    paginationRequested: true, page: 2, pageSize: 50,
  });
});

it('rejects non-membership roles and nested query values before reaching persistence', () => {
  for (const role of ['SUPER_ADMIN', 'unknown', ['STUDENT'], { value: 'STUDENT' }]) {
    assert.deepEqual(parseInstitutionUserDirectoryQuery({ role }), { ok: false, error: 'INVALID_ROLE' });
  }
  for (const classroomId of [['class-a'], { id: 'class-a' }, 'x'.repeat(129)]) {
    assert.deepEqual(parseInstitutionUserDirectoryQuery({ classroomId }), { ok: false, error: 'INVALID_CLASSROOM' });
  }
  for (const search of [['person'], { term: 'person' }, 'x'.repeat(161)]) {
    assert.deepEqual(parseInstitutionUserDirectoryQuery({ search }), { ok: false, error: 'INVALID_SEARCH' });
  }
});

it('rejects ambiguous or oversized page requests rather than coercing arrays and objects', () => {
  for (const query of [
    { page: ['1'] }, { pageSize: ['25'] }, { page: { number: '1' } },
    { page: '0' }, { page: '1e3' }, { page: '1.5' },
    { page: '9007199254740992' }, { pageSize: '0' }, { pageSize: '101' },
    { page: '9007199254740991', pageSize: '100' },
  ]) {
    assert.deepEqual(parseInstitutionUserDirectoryQuery(query), { ok: false, error: 'INVALID_PAGINATION' });
  }
});

it('accepts a legacy non-paginated search without a page number', () => {
  const parsed = parseInstitutionUserDirectoryQuery({ role: 'TEACHER', search: '  physics ' });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.paginationRequested, false);
  assert.equal(parsed.search, 'physics');
  assert.equal(parsed.role, 'TEACHER');
});
