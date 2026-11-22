import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ISO_COUNTRY_CODES, isISOCountryCode, isIanaTimeZone, getCountryOptions, getTimezoneOptions,
} from '../src/shared/regions.ts';

it('country options cover the complete ISO 3166-1 alpha-2 list, not a local shortlist', () => {
  assert.equal(ISO_COUNTRY_CODES.length, 249);
  assert.equal(new Set(ISO_COUNTRY_CODES).size, ISO_COUNTRY_CODES.length);
  for (const code of ['YE', 'SA', 'US', 'IN', 'JP', 'BR', 'FR', 'DE', 'ZA']) {
    assert.equal(isISOCountryCode(code), true, code);
  }
  for (const code of ['XX', '', 'UK', '__proto__']) assert.equal(isISOCountryCode(code), false, code);
  const names = getCountryOptions('en');
  assert.equal(names.length, 249);
  assert.ok(names.some(option => option.code === 'US' && option.label.includes('United States')));
});

it('timezone choices are validated as real IANA identifiers', () => {
  assert.equal(isIanaTimeZone('UTC'), true);
  assert.equal(isIanaTimeZone('Asia/Aden'), true);
  assert.equal(isIanaTimeZone('America/New_York'), true);
  assert.equal(isIanaTimeZone('Mars/Olympus'), false);
  assert.equal(isIanaTimeZone(''), false);
  const zones = getTimezoneOptions('Asia/Aden');
  assert.ok(zones.includes('UTC'));
  assert.ok(zones.includes('Asia/Aden'));
});

it('institution settings reuse global country options and explicitly persist the timezone', async () => {
  const { readFileSync } = await import('node:fs');
  const settings = readFileSync('src/platform/pages/SchoolSettingsPage.tsx', 'utf8');
  assert.match(settings, /countryOptions\.map\(/);
  assert.match(settings, /activeContext\?\.type === 'ORGANIZATION'/,
    'institution settings must require institutional context before enabling edits');
  assert.match(settings, /activeContext\.organizationId === organization\?\.id/,
    'the visible institution must match the active tenant before enabling edits');
  assert.doesNotMatch(settings, /user\?\.role === 'SUPER_ADMIN'/,
    'a platform-wide or legacy account role is not an organization membership');
  assert.match(settings, /timezoneOptions\.map\(/);
  assert.match(settings, /list="rtiqa-settings-timezones"/);
  assert.match(settings, /isISOCountryCode\(countryCode\)/);
  assert.match(settings, /isIanaTimeZone\(timezone\)/);
  assert.match(settings, /countryCode: countryCode\.trim\(\)\.toUpperCase\(\)/);
  assert.match(settings, /setTimezone\(''\)/);
  assert.match(settings, /timezone,\s*locale: organizationLocale/,
    'save payload must retain both the timezone and institution language');
  assert.doesNotMatch(settings, /<option value="SA">/);
});

it('onboarding accepts manual IANA zones when a browser does not enumerate all timezones', async () => {
  const { readFileSync } = await import('node:fs');
  const wizard = readFileSync('src/platform/pages/OnboardingWizardPage.tsx', 'utf8');
  assert.match(wizard, /list="rtiqa-registration-timezones"/);
  assert.match(wizard, /isIanaTimeZone\(timezone\)/);
  assert.match(wizard, /setTimezone\(e\.target\.value\.trim\(\)\)/);
});

// The institution locale is metadata, separate from the personal UI preference.
it('institution language can be changed without affecting personal interface locale', async () => {
  const { readFileSync } = await import('node:fs');
  const settings = readFileSync('src/platform/pages/SchoolSettingsPage.tsx', 'utf8');
  assert.match(settings, /usePlatformLocale\(\)/);
  assert.match(settings, /getCountryOptions\(interfaceLocale\)/);
  assert.match(settings, /setOrganizationLocale\(orgData\.locale \|\| 'ar'\)/);
  assert.match(settings, /setOrganizationLocale\(res\.data\.locale \|\| organizationLocale\)/);
  assert.match(settings, /locale: organizationLocale/);
  assert.match(settings, /id="rtiqa-organization-locale"/);
  assert.match(settings, /<option value="en">English<\/option>/);
});

// Static regression for stale cross-tenant requests: no test server needed to
// verify that the UI drops results from an old active organization.
it('institution settings ignore late requests and stale save responses after tenant switching', async () => {
  const { readFileSync } = await import('node:fs');
  const page = readFileSync('src/platform/pages/SchoolSettingsPage.tsx', 'utf8');
  assert.match(page, /const requestId = \+\+loadSequence\.current/);
  assert.match(page, /activeOrgIdRef\.current === requestedOrgId/);
  assert.match(page, /if \(!isCurrent\(\)\) return/);
  assert.match(page, /orgData\.id !== requestedOrgId/);
  assert.match(page, /formOrgIdRef\.current === organization\?\.id/);
  assert.match(page, /setAuditLogs\(\[\]\)/);
  assert.match(page, /activeOrgIdRef\.current !== savingOrgId/);
  assert.match(page, /res\.data\.id !== savingOrgId/);
});

it('late audit refresh and success timers cannot repaint another institution', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/platform/pages/SchoolSettingsPage.tsx', 'utf8');
  const save = src.slice(src.indexOf('const handleSaveSettings'), src.indexOf('  return (\n    <div', src.indexOf('const handleSaveSettings')));
  assert.match(save, /await refreshUser\(\)\.catch\(\(\) => \{\}\);\s*if \(activeOrgIdRef\.current !== savingOrgId\) return/);
  assert.match(save, /await platformApi\.getAuditLogs\(\)\.catch\(\(\) => null\);\s*if \(activeOrgIdRef\.current !== savingOrgId\) return/);
  assert.match(save, /if \(activeOrgIdRef\.current === savingOrgId\) setIsSaved\(false\)/);
});

it('institution settings remain editable when supplemental academic or audit reads fail', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync('src/platform/pages/SchoolSettingsPage.tsx', 'utf8');
  assert.match(source, /platformApi\.getOrganization\(\),\s*platformApi\.getAcademicYears\(\)\.catch\(\(\) => null\),\s*platformApi\.getAuditLogs\(\)\.catch\(\(\) => null\)/);
  assert.match(source, /setSupplementalWarning\('تم تحميل ملف المؤسسة/);
  assert.match(source, /\[organization\?\.id, activeOrgId\]/);
  assert.match(source, /orgData\.id !== requestedOrgId/, 'tenant-identity guard must remain in place');
});

it('institution settings trust the authenticated organization response rather than a fallback cached tenant', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync('src/platform/pages/SchoolSettingsPage.tsx', 'utf8');
  assert.match(source, /const orgData = \(orgRes as .*\)\?\.data;/);
  assert.doesNotMatch(source, /const orgData = .*\?\.data \|\| organization/);
  assert.match(source, /if \(!orgData \|\| orgData\.id !== requestedOrgId\)/);
});

it('worldwide onboarding country labels react to the chosen institutional language', async () => {
  const { readFileSync } = await import('node:fs');
  const wizard = readFileSync('src/platform/pages/OnboardingWizardPage.tsx', 'utf8');
  assert.match(wizard, /getCountryOptions\(organizationLocale\)/);
  assert.doesNotMatch(wizard, /getCountryOptions\('ar'\)/);
  assert.match(wizard, /onChange=\{\(e\) => setOrganizationLocale\(e\.target\.value as 'ar' \| 'en'\)\}/);
  assert.equal(getCountryOptions('ar').length, getCountryOptions('en').length);
});
