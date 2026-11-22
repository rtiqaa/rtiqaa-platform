import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateOrganizationSettingsLocation as validate } from '../server/platform/organizationSettingsValidation.ts';

const existing = { countryCode: 'SA', timezone: 'Asia/Riyadh' };

it('institution settings reject unknown countries and invalid zones before updating data', () => {
  for (const countryCode of ['XX', '', 'TOOLONG', '__proto__', null, 7]) {
    assert.deepEqual(validate({ countryCode, name: 'Must not change' }, existing),
      { valid: false, error: 'INVALID_COUNTRY_CODE' });
  }
  for (const timezone of ['', 'Mars/Olympus', null, 9]) {
    assert.deepEqual(validate({ timezone }, existing),
      { valid: false, error: 'INVALID_TIMEZONE' });
  }
  assert.deepEqual(validate({ locale: 'fr' }, existing), { valid: false, error: 'INVALID_LOCALE' });
  assert.deepEqual(validate([], existing), { valid: false, error: 'INVALID_ORGANIZATION_SETTINGS' });
});

it('new worldwide markets require an explicit valid IANA timezone', () => {
  assert.deepEqual(validate({ countryCode: 'US' }, existing),
    { valid: false, error: 'TIMEZONE_REQUIRED' });
  assert.deepEqual(validate({ countryCode: 'US', timezone: 'America/New_York', locale: 'en' }, existing),
    { valid: true, countryCode: 'US', timezone: 'America/New_York' });
  assert.deepEqual(validate({ countryCode: 'IN', timezone: 'Asia/Kolkata' }, existing),
    { valid: true, countryCode: 'IN', timezone: 'Asia/Kolkata' });
});

it('old region-only clients preserve supported single-timezone country transitions', () => {
  assert.deepEqual(validate({ countryCode: ' ye ' }, existing),
    { valid: true, countryCode: 'YE', timezone: 'Asia/Aden' });
  assert.deepEqual(validate({ countryCode: 'OM' }, existing),
    { valid: true, countryCode: 'OM', timezone: 'Asia/Muscat' });
  assert.deepEqual(validate({ countryCode: 'SA' }, existing),
    { valid: true, countryCode: 'SA', timezone: undefined });
});

it('organization update route validates before mutating data', () => {
  const route = readFileSync('server/platform/routes/dashboardRoutes.ts', 'utf8');
  const prepareStart = route.indexOf('const prepareOrganizationSettings =');
  const persistStart = route.indexOf('const persistOrganizationSettings =', prepareStart);
  const routeStart = route.indexOf("dashboardRouter.put('/organization'");
  const auditRouteStart = route.indexOf("// GET /api/v1/dashboard/audit-logs", routeStart);
  const prepare = route.slice(prepareStart, persistStart);
  const handler = route.slice(routeStart, auditRouteStart);
  assert.ok(prepareStart !== -1 && persistStart > prepareStart);
  assert.ok(routeStart !== -1 && auditRouteStart > routeStart);
  assert.ok(prepare.indexOf('validateOrganizationSettingsLocation(body, organization)') >= 0);
  assert.ok(prepare.indexOf('if (!location.valid)') < prepare.indexOf('updates: {'),
    'invalid settings must be rejected before building updates');
  assert.match(route, /location\.timezone/);
  assert.match(route, /location\.countryCode/);
  assert.ok(handler.indexOf('prepareOrganizationSettings(req.body, org)') >= 0);
  assert.ok(handler.indexOf('if (!prepared.valid)') < handler.indexOf('persistOrganizationSettings(req, org, prepared.updates)'),
    'validation must finish before organization data is persisted');
});

it('institution timezone setting has an accessible label', () => {
  const page = readFileSync('src/platform/pages/SchoolSettingsPage.tsx', 'utf8');
  assert.match(page, /<label htmlFor="organization-timezone"/);
  assert.match(page, /id="organization-timezone"/);
});
