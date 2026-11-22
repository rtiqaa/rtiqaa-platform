import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name: string) => readFileSync(new URL(`../server/platform/routes/${name}.ts`, import.meta.url), 'utf8');
const parent = read('academicRoutes');
const routes = [
  ['years', 'academicYearsRouter', 'academicYearsRoutes'],
  ['terms', 'academicTermsRoutes', 'academicTermsRoutes'],
  ['grades', 'academicGradeLevelsRoutes', 'academicGradeLevelsRoutes'],
  ['classrooms', 'academicClassroomsRoutes', 'academicClassroomsRoutes'],
  ['subjects', 'academicSubjectsRoutes', 'academicSubjectsRoutes'],
] as const;

test('academic route modules preserve parent authentication and original registration order', () => {
  let previous = parent.indexOf('academicRouter.use(requireAuth)');
  assert.ok(previous >= 0, 'parent must authenticate');
  for (const [path, name] of routes) {
    const position = parent.indexOf(`academicRouter.use('/${path}', ${name})`);
    assert.ok(position > previous, `${path} must mount after auth and prior group`);
    previous = position;
  }
  for (const [path, name] of [['teacher-assignments', 'academicTeacherAssignmentsRoutes'], ['enrollments', 'academicEnrollmentsRoutes'], ['parent-links', 'academicParentLinksRoutes']] as const) {
    const position = parent.indexOf(`academicRouter.use('/${path}', ${name})`);
    assert.ok(position > previous, `${path} must remain after earlier routes`);
    previous = position;
  }
});

test('each extracted academic CRUD group retains read and admin-only write guards', () => {
  for (const [, name, file] of routes) {
    const code = read(file);
    for (const [method, path] of [['get', '/'], ['get', '/:id'], ['post', '/'], ['put', '/:id'], ['delete', '/:id']] as const) {
      const call = `${name}.${method}('${path}'`;
      assert.equal(code.split(call).length - 1, 1, `${name} ${call}`);
      if (method !== 'get') {
        assert.ok(code.includes(`${call}, requireRoles(['ORG_ADMIN', 'SUPER_ADMIN'])`), `${name} ${method} guard`);
      }
    }
  }
});

test('academic scope remains shared for classroom and subject reads', () => {
  for (const name of ['academicClassroomsRoutes', 'academicSubjectsRoutes']) {
    const code = read(name);
    assert.ok(code.includes('permittedAcademicScope(req)'), name);
  }
  const scope = read('academicScope');
  for (const role of ['TEACHER', 'STUDENT', 'PARENT']) assert.ok(scope.includes(`role === '${role}'`));
  assert.ok(scope.includes('academicOrganization(req).id'));
  assert.ok(parent.includes('NO_ORGANIZATION_MEMBERSHIP'), 'parent rejects missing tenant context');
});

test('sensitive academic routes preserve role and organization boundaries', () => {
  const teacher = read('academicTeacherAssignmentsRoutes');
  const enrollment = read('academicEnrollmentsRoutes');
  const links = read('academicParentLinksRoutes');
  assert.ok(teacher.includes("requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER'])"));
  for (const code of [teacher, enrollment, links]) {
    assert.ok(code.includes("requireRoles(['ORG_ADMIN', 'SUPER_ADMIN'])"), 'admin-only mutations');
  }
  assert.ok(enrollment.includes('organizationRoleOf(req)'));
  assert.ok(enrollment.includes('listParentStudentLinksInTransaction'));
  assert.ok(enrollment.includes('academicOrganization(req).id'));
  assert.ok(links.includes('organizationRoleOf(req)'));
  assert.ok(links.includes('allowedStudents.has('));
  assert.ok(links.includes('academicOrganization(req).id'));
});


test('academic entrypoint rejects absent or mismatched organization before mounting routes', () => {
  const guard = parent.slice(parent.indexOf('academicRouter.use(requireAuth)'), parent.indexOf("academicRouter.use('/years'"));
  assert.ok(guard.includes('req.user.organizationId !== req.organization.id'), 'cross-organization context must be denied');
  assert.ok(guard.includes("error: 'UNAUTHORIZED'"), 'unauthenticated requests must be denied');
  assert.ok(guard.includes("error: 'NO_ORGANIZATION_MEMBERSHIP'"), 'missing tenant context must be denied');
  assert.ok(guard.includes("req.user.role === 'PENDING'"), 'pending users must be denied');
  assert.ok(guard.includes("req.user.role === 'GUEST'"), 'guest users must be denied');
  assert.ok(guard.indexOf('req.user.organizationId !== req.organization.id') < guard.indexOf('next();'), 'tenant guard must run before next');
});

test('all academic modules use the shared checked request context', () => {
  const modules = ['academicScope', 'academicYearsRoutes', 'academicTermsRoutes', 'academicGradeLevelsRoutes', 'academicClassroomsRoutes', 'academicSubjectsRoutes', 'academicTeacherAssignmentsRoutes', 'academicEnrollmentsRoutes', 'academicParentLinksRoutes'];
  for (const module of modules) {
    const code = read(module);
    assert.doesNotMatch(code, /req\.(?:user|organization)!/, `${module} must not use non-null request assertions`);
    assert.match(code, /academic(?:Organization|User)\(req\)/, `${module} must use validated context`);
  }
  const helper = read('academicRequestContext');
  assert.match(helper, /req\.user\.organizationId !== req\.organization\.id/, 'shared context must check organization equality');
  assert.match(helper, /ACADEMIC_ORGANIZATION_CONTEXT_MISSING/, 'missing organization must fail closed');
});
