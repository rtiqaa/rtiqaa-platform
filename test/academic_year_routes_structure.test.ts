import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const main = readFileSync(new URL('../server/platform/routes/academicRoutes.ts', import.meta.url), 'utf8');
const years = readFileSync(new URL('../server/platform/routes/academicYearsRoutes.ts', import.meta.url), 'utf8');

test('academic years remain mounted behind the parent authentication guard', () => {
  const auth = main.indexOf('academicRouter.use(requireAuth)');
  const mount = main.indexOf("academicRouter.use('/years', academicYearsRouter)");
  const terms = main.indexOf("academicRouter.use('/terms', academicTermsRoutes)");
  assert.ok(auth >= 0 && mount > auth && terms > mount);
});

test('academic years retain all five endpoints and write-role guards', () => {
  for (const [method, path] of [['get', '/'], ['get', '/:id'], ['post', '/'], ['put', '/:id'], ['delete', '/:id']] as const) {
    const route = `academicYearsRouter.${method}('${path}'`;
    assert.equal(years.split(route).length - 1, 1, route);
    if (method !== 'get') {
      assert.ok(years.includes(`${route}, requireRoles(['ORG_ADMIN', 'SUPER_ADMIN'])`), route);
    }
  }
});
