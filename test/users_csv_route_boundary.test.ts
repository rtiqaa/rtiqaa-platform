import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('CSV preview/import route split retains exact HTTP paths and server tenant guard', () => {
  const users = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const csv = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  assert.match(users, /userRouter\.use\(requireAuth, requireOrg\)/);
  assert.match(users, /userRouter\.use\(csvImportRouter\)/);
  assert.match(csv, /csvImportRouter\.post\(\s*'\/import-csv\/preview'/);
  assert.match(csv, /csvImportRouter\.post\('\/import-csv'/);
  assert.match(csv, /requireRoles\(\['ORG_ADMIN', 'SUPER_ADMIN'\]\)/);
  assert.doesNotMatch(users, /userRouter\.post\('\/import-csv'/);
});

it('CSV validation and identity linking remain in the extracted routes', () => {
  const csv = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  for (const contract of [
    'parseCsvRows(csvContent)', 'seenEmailsInFile',
    'identity.findUserByEmail(email, organizationId)',
    'identity.isClassroomInOrg(classroomId, organizationId)',
    'provisionInstitutionAccount(', 'issueAccountCredentialSetup(',
    'BULK_IMPORT_REQUESTED',
  ]) assert.ok(csv.includes(contract), contract);
  const helper = readFileSync('server/platform/routes/institutionAccountProvisioning.ts', 'utf8');
  assert.match(helper, /identity\.createInvitation\(/);
  assert.match(helper, /identity\.createUser\(/);
  const users = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  assert.match(users, /userRouter\.post\('\/'/);
  assert.match(users, /userRouter\.delete\('\/:id'/);
  assert.match(users, /provisionInstitutionAccount\(/);
});

it('CSV dry run validates the actual import role and target classroom before advertising valid rows', () => {
  const csv = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  const roleGuards = csv.match(/targetRole !== 'STUDENT' && targetRole !== 'TEACHER'/g) || [];
  assert.equal(roleGuards.length, 1, 'shared validation must reject an unsupported role');
  assert.match(csv, /role !== 'STUDENT'\s*\|\|\s*!\(await identity\.isClassroomInOrg\(classroomId, organizationId\)\)/);
  const classroomGuards = csv.match(/await isInvalidClassroom\(targetClassroomId, targetRole, organizationId\)/g) || [];
  assert.equal(classroomGuards.length, 1, 'shared validation must enforce classroom ownership');
  const routeGuards = csv.match(/await validateCsvInput\(req\.body, organization\.id\)/g) || [];
  assert.equal(routeGuards.length, 2, 'both preview and import must invoke the same role and classroom validation');
  const ui = readFileSync('src/platform/components/CsvImportModal.tsx', 'utf8');
  assert.match(ui, /previewImportCsv\(\s*csvText, targetRole, targetRole === 'STUDENT' \? selectedClassroomId : undefined/);
});

it('CSV preview discards delayed results after changing the role, classroom or file content', () => {
  const source = readFileSync('src/platform/components/CsvImportModal.tsx', 'utf8');
  assert.match(source, /const previewGeneration = useRef\(0\)/);
  assert.match(source, /const requestId = \+\+previewGeneration\.current/);
  assert.match(source, /if \(requestId === previewGeneration\.current\) setPreviewData\(res\)/);
  assert.match(source, /const invalidatePreview = \(\) =>/);
  assert.match(source, /setSelectedClassroomId\(e\.target\.value\);\s*invalidatePreview\(\)/);
  assert.match(source, /setCsvText\(e\.target\.value\);\s*invalidatePreview\(\)/);
  assert.match(source, /setTargetRole\('TEACHER'\);\s*invalidatePreview\(\)/);
  assert.match(source, /role="note"/);
  assert.match(source, /student1@example\.test/);
});

it('quoted CSV fields retain commas, semicolons and escaped quotes in their original columns', async () => {
  const { splitCsvRow } = await import('../server/platform/routes/csvRowParser.ts');
  assert.deepEqual(splitCsvRow('"Saleh, Ahmed",person@example.test,STD-7'), [
    'Saleh, Ahmed', 'person@example.test', 'STD-7',
  ]);
  assert.deepEqual(splitCsvRow('"Math; Physics";teacher@example.test;Specialty'), [
    'Math; Physics', 'teacher@example.test', 'Specialty',
  ]);
  assert.deepEqual(splitCsvRow('"Said ""The Tutor""",tutor@example.test'), [
    'Said "The Tutor"', 'tutor@example.test',
  ]);
  assert.deepEqual(splitCsvRow('Name,Email,Classroom'), ['Name', 'Email', 'Classroom']);
  const route = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  assert.equal((route.match(/const cols = splitCsvRow\(line\)/g) || []).length, 2,
    'dry run and commit must interpret columns the same way');
});

it('CSV dry-run treats existing pending tenant invitations the same as the write path', () => {
  const csv = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  const preview = csv.slice(0, csv.indexOf('const parseImportRow'));
  const write = csv.slice(csv.indexOf("// POST /api/v1/users/import-csv (Bulk Import"));
  assert.match(preview, /identity\.getPendingInvitationsByEmail\(email\)/);
  assert.match(write, /await importCsvRows\(/);
  const importRows = csv.slice(csv.indexOf('const importCsvRows'), csv.indexOf('// POST /api/v1/users/import-csv (Bulk Import'));
  assert.match(importRows, /await provisionInstitutionAccount\(/);
  const helper = readFileSync('server/platform/routes/institutionAccountProvisioning.ts', 'utf8');
  assert.match(helper, /identity\.getPendingInvitationsByEmail\(email\)/);
  assert.match(helper, /pending\.some\(\(invitation\) => invitation\.organizationId === input\.organizationId\)/);
});

it('institutional user responses allowlist public fields and exclude credential internals', async () => {
  const { toInstitutionUserSummary } = await import('../server/platform/routes/institutionUserSummary.ts');
  const fullUser = {
    id: 'user-1', organizationId: 'legacy-other-tenant', email: 'learner@example.test',
    fullName: 'Learner', role: 'STUDENT', isActive: true,
    createdAt: '2026-01-01', updatedAt: '2026-01-02',
    passwordHash: 'SECRET_PASSWORD_HASH', authVersion: 42,
    googleId: 'SECRET_OAUTH_SUBJECT', authProviders: ['google'],
  } as Parameters<typeof toInstitutionUserSummary>[0];
  const view = toInstitutionUserSummary(fullUser, 'scoped-tenant');
  assert.equal(view.organizationId, 'scoped-tenant');
  for (const secret of ['passwordHash', 'authVersion', 'googleId', 'authProviders']) {
    assert.equal(Object.hasOwn(view, secret), false, secret);
  }
  const users = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const csv = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  assert.match(users, /data: users\.map\(\(u\) => toInstitutionUserSummary/);
  assert.match(users, /data: toInstitutionUserSummary\(user, organization\.id\)/);
  assert.match(csv, /\.\.\.toInstitutionUserSummary\(user, organization\.id\)/);
  assert.doesNotMatch(users, /data: \{ \.\.\.user/);
  assert.doesNotMatch(csv, /imported\.push\(\{ \.\.\.user/);
});

it('CSV import prevents double submit and obsolete browser file reads', () => {
  const source = readFileSync('src/platform/components/CsvImportModal.tsx', 'utf8');
  assert.match(source, /const submittingRef = useRef\(false\)/);
  assert.match(source, /if \(!csvText\.trim\(\) \|\| submittingRef\.current\) return/);
  assert.match(source, /submittingRef\.current = true/);
  assert.match(source, /submittingRef\.current = false/);
  assert.match(source, /const readId = \+\+fileReadGeneration\.current/);
  assert.match(source, /if \(readId !== fileReadGeneration\.current \|\| submittingRef\.current\) return/);
  assert.match(source, /isBusy=\{isSubmitting\}/);
  assert.match(source, /<textarea\s+disabled=\{isSubmitting\}/);
});

it('malformed CSV quotes are rejected rather than silently shifting identity columns', async () => {
  const { splitCsvRow, CsvParseError } = await import('../server/platform/routes/csvRowParser.ts');
  for (const malformed of ['"Unclosed,person@example.test', '"Closed"trailing,person@example.test', 'Bad"Quote,person@example.test']) {
    assert.throws(() => splitCsvRow(malformed), CsvParseError);
  }
  assert.deepEqual(splitCsvRow('"Ahmed, Saleh",a@example.test'), ['Ahmed, Saleh', 'a@example.test']);
  const routes = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  assert.match(routes, /for \(const line of rows\) splitCsvRow\(line\)/);
  assert.equal((routes.match(/error instanceof CsvParseError/g) || []).length, 2);
});

it('bulk CSV returns per-row failures without hiding previously imported identities', () => {
  const csv = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  assert.match(csv, /for \(const \[index, line\] of rows\.entries\(\)\) \{\s*try \{/);
  assert.match(csv, /errors\.push\(\{ row: index \+ 2, reason: 'تعذر تأكيد نتيجة الصف/);
  assert.match(csv, /partialSuccess: imported\.length > 0 && errors\.length > 0/);
  const ui = readFileSync('src/platform/components/CsvImportModal.tsx', 'utf8');
  assert.match(ui, /importResult\.errors\.slice\(0, 20\)\.map/);
  assert.match(ui, /أعد إرسالها وحدها/);
});

it('an ambiguous import transport failure never advises repeating the complete batch', () => {
  const modal = readFileSync('src/platform/components/CsvImportModal.tsx', 'utf8');
  assert.match(modal, /تعذر التأكد من نتيجة الاستيراد/);
  assert.match(modal, /راجع قائمة المستخدمين والدعوات قبل إعادة الإرسال/);
  assert.match(modal, /importResult\.importedCount > 0/);
  const routes = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  assert.match(routes, /if \(!updated\) return \{ status: 404, body: \{ success: false, error: 'USER_NOT_FOUND'/);
  assert.doesNotMatch(routes, /data: updated \? toInstitutionUserSummary/);
});

it('CSV result does not report a zero-success batch as a successful import', () => {
  const ui = readFileSync('src/platform/components/CsvImportModal.tsx', 'utf8');
  assert.match(ui, /if \(result\.summary\.importedCount > 0\) onSuccess\(\)/);
  assert.match(ui, /handleImportSuccess\(res\)/);
  assert.match(ui, /لم يُنشأ أي حساب جديد/);
  assert.match(ui, /importResult\.createdCount > 0/);
  assert.match(ui, /importResult\.invitations\.map/);
  assert.match(ui, /importResult\.importedCount > 0/);
});

it('institution provisioning serializes both adapters and records committed rows before email delivery', () => {
  const helper = readFileSync('server/platform/routes/institutionAccountProvisioning.ts', 'utf8');
  assert.match(helper, /pg_advisory_xact_lock/);
  assert.match(helper, /serializeMemoryEmail\(email, \(\) => work\(undefined\)\)/);
  assert.match(helper, /withInstitutionAccountEmailLock\(email, input\.organizationId, input\.createdBy/);
  assert.match(helper, /createInstitutionInvitation[\s\S]*withInstitutionAccountEmailLock/);
  assert.match(helper, /identity\.transaction\(/);
  assert.doesNotMatch(helper, /issueAccountCredentialSetup/);
  const csv = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  assert.match(csv, /imported\.push\(entry\);\s*const setup = await issueAccountCredentialSetup/);
  assert.match(csv, /uncertainCount: errors\.filter\(error => error\.uncertain\)\.length/);
});
