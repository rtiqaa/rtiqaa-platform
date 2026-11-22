import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AcademicRequestGate, academicViewScopeKey,
  type AcademicRequestScope,
} from '../src/platform/pages/academic/academicRequestGate.ts';
import {
  readAcademicDomain,
  type AcademicDomain,
  type AcademicReadClient,
} from '../src/platform/pages/academic/academicDataLoaders.ts';

const methods: Record<AcademicDomain, string[]> = {
  calendar: ['getAcademicYears', 'getTerms'],
  grades_classrooms: ['getGradeLevels', 'getClassrooms'],
  subjects: ['getSubjects'],
  teacher_assignments: [
    'getTeacherAssignments', 'getUsers:TEACHER', 'getSubjects',
    'getClassrooms', 'getCourses', 'getTerms',
  ],
  student_enrollments: [
    'getStudentEnrollments', 'getUsers:STUDENT', 'getAcademicYears', 'getClassrooms',
  ],
  parent_links: ['getParentStudentLinks', 'getUsers:PARENT', 'getUsers:STUDENT'],
};

function fixture(calls: string[]): AcademicReadClient {
  return new Proxy({}, {
    get(_target, name) {
      return (...args: Array<{ role?: string }>) => {
        const role = args[0]?.role;
        calls.push(role ? String(name) + ':' + role : String(name));
        return Promise.resolve({ success: true, data: [] });
      };
    },
  }) as unknown as AcademicReadClient;
}

it('reads only the selected domain references, without eager 12-request loading', async () => {
  for (const domain of Object.keys(methods) as AcademicDomain[]) {
    const calls: string[] = [];
    await readAcademicDomain(domain, fixture(calls));
    assert.deepEqual(calls, methods[domain], domain);
  }
});

it('one failed academic domain does not prevent a later independent domain read', async () => {
  const calls: string[] = [];
  const api = new Proxy({}, {
    get(_target, name) {
      return () => {
        calls.push(String(name));
        return name === 'getAcademicYears'
          ? Promise.reject(new Error('calendar unavailable'))
          : Promise.resolve({ success: true, data: [] });
      };
    },
  }) as unknown as AcademicReadClient;
  await assert.rejects(readAcademicDomain('calendar', api), /calendar unavailable/);
  const subjects = await readAcademicDomain('subjects', api);
  assert.deepEqual(subjects, { subjects: [] });
  assert.ok(calls.includes('getSubjects'));
});

const startScope = (): AcademicRequestScope => ({
  token: 'token-one',
  tenantSlug: 'school-a',
  sessionGeneration: 1,
  contextType: 'ORGANIZATION',
});

it('rejects stale responses after a newer tab or refresh request', () => {
  const scope = startScope();
  const gate = new AcademicRequestGate(() => scope);
  gate.activate();
  const first = gate.begin();
  assert.equal(first(), true);
  const latest = gate.begin();
  assert.equal(first(), false);
  assert.equal(latest(), true);
  gate.invalidate();
  assert.equal(latest(), false);
  gate.activate();
  const reactivated = gate.begin();
  assert.equal(reactivated(), true);
});

it('rejects responses from the former tenant, session or context type', () => {
  let scope = startScope();
  const gate = new AcademicRequestGate(() => scope);
  gate.activate();
  const oldTenant = gate.begin();
  scope = { ...scope, tenantSlug: 'school-b' };
  assert.equal(oldTenant(), false);
  const oldToken = gate.begin();
  scope = { ...scope, token: 'token-two', sessionGeneration: 2 };
  assert.equal(oldToken(), false);
  const oldContext = gate.begin();
  scope = { ...scope, contextType: 'PERSONAL' };
  assert.equal(oldContext(), false);
});

it('changes the data boundary for a different membership inside the same school', () => {
  const membership = {
    userId: 'user', organizationId: 'org', membershipId: 'membership-one',
    role: 'ORG_ADMIN', tenantSlug: 'school-a', sessionGeneration: 1,
  };
  const oldKey = academicViewScopeKey(membership);
  assert.notEqual(oldKey, academicViewScopeKey({ ...membership, membershipId: 'membership-two' }));
  assert.notEqual(oldKey, academicViewScopeKey({ ...membership, role: 'TEACHER' }));
  assert.notEqual(oldKey, academicViewScopeKey({ ...membership, organizationId: 'another-org' }));
  assert.notEqual(oldKey, academicViewScopeKey({ ...membership, sessionGeneration: 2 }));
});

it('independent request gates do not cancel another domain read', () => {
  const firstGate = new AcademicRequestGate(startScope);
  const secondGate = new AcademicRequestGate(startScope);
  firstGate.activate();
  secondGate.activate();
  const firstRead = firstGate.begin();
  const secondRead = secondGate.begin();
  assert.equal(firstRead(), true);
  assert.equal(secondRead(), true);
  const newerSecondRead = secondGate.begin();
  assert.equal(firstRead(), true);
  assert.equal(secondRead(), false);
  assert.equal(newerSecondRead(), true);
  firstGate.invalidate();
  assert.equal(firstRead(), false);
  assert.equal(newerSecondRead(), true);
});
