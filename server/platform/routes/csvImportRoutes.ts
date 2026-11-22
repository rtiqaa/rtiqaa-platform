import { identity } from '../identity/index.ts';
import { randomUUID } from 'node:crypto';
import { recordAuditLog } from '../auditLogPersistence.ts';
import express from 'express';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles } from '../auth.ts';
import type { Organization, User } from '../types.ts';
import type { AccountSetupDelivery } from '../accountCredentialSetup.ts';
import { provisionInstitutionAccount } from './institutionAccountProvisioning.ts';
import { issueAccountCredentialSetup } from '../accountCredentialSetup.ts';
import { CsvParseError, splitCsvRow } from './csvRowParser.ts';
import { toInstitutionUserSummary } from './institutionUserSummary.ts';

// This child router inherits requireAuth + requireOrg from userRouter.
export const csvImportRouter = express.Router();
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Helper for parsing CSV lines safely
const parseCsvRows = (csvContent: string) => {
  const lines = csvContent.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length < 2) return { header: [], rows: [] };

  const header = splitCsvRow(lines[0]).map((h) => h.toLowerCase());
  const rows = lines.slice(1);
  // Validate every record before either endpoint reads or writes any user.
  // A malformed later line must never produce a partial import.
  for (const line of rows) splitCsvRow(line);
  return { header, rows };
};

const getPreviewRowError = async (
  email: string,
  seenEmails: Set<string>,
  organizationId: string,
): Promise<string | undefined> => {
  if (!EMAIL_REGEX.test(email)) return 'صيغة البريد الإلكتروني غير صالحة';
  if (seenEmails.has(email)) return 'البريد الإلكتروني مكرر في الملف';
  seenEmails.add(email);

  if (await identity.findUserByEmail(email, organizationId)) {
    return 'البريد مسجل بالفعل في هذه المدرسة';
  }
  const pending = await identity.getPendingInvitationsByEmail(email);
  if (pending.some(invitation => invitation.organizationId === organizationId)) {
    return 'توجد دعوة صالحة لهذا البريد في المؤسسة؛ استخدم الدعوة الحالية';
  }
  return undefined;
};

const previewCsvRow = async (line: string, row: number, seenEmails: Set<string>, organizationId: string) => {
  const cols = splitCsvRow(line);
  const [fullName = '', rawEmail = '', identifier = '', phone = ''] = cols;
  const email = rawEmail.toLowerCase().trim();
  const missingRequiredField = !fullName || !rawEmail;
  const errorMessage = missingRequiredField
    ? 'الاسم والبريد الإلكتروني حقلان إلزاميان'
    : await getPreviewRowError(email, seenEmails, organizationId);
  return {
    row,
    fullName,
    email: missingRequiredField ? rawEmail : email,
    identifier,
    phone,
    isValid: !errorMessage,
    errorMessage,
  };
};

const isInvalidClassroom = async (classroomId: unknown, role: string, organizationId: string) =>
  Boolean(classroomId && (typeof classroomId !== 'string' || role !== 'STUDENT' || !(await identity.isClassroomInOrg(classroomId, organizationId))));

type CsvInputError = { error: 'NO_CSV_DATA' | 'INVALID_ROLE' | 'INVALID_CLASSROOM'; message?: string };

const validateCsvInput = async (body: Record<string, unknown> | null | undefined, organizationId: string): Promise<CsvInputError | null> => {
  const { csvContent, targetRole = 'STUDENT', targetClassroomId } = body || {};
  if (!csvContent || typeof csvContent !== 'string') {
    return { error: 'NO_CSV_DATA', message: 'يرجى إرسال بيانات ملف CSV' };
  }
  if (targetRole !== 'STUDENT' && targetRole !== 'TEACHER') return { error: 'INVALID_ROLE' };
  if (await isInvalidClassroom(targetClassroomId, targetRole, organizationId)) return { error: 'INVALID_CLASSROOM' };
  return null;
};

const buildCsvPreview = async (rows: string[], organizationId: string) => {
  const seenEmailsInFile = new Set<string>();
  const previewRows: Awaited<ReturnType<typeof previewCsvRow>>[] = [];
  for (const [index, line] of rows.entries()) {
    previewRows.push(await previewCsvRow(line, index + 2, seenEmailsInFile, organizationId));
  }
  return previewRows;
};

// POST /api/v1/users/import-csv/preview (Dry-run parser for CSV data)
csvImportRouter.post(
  '/import-csv/preview',
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const organization = req.organization;
      if (!organization) return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP' });
      const { csvContent, targetRole = 'STUDENT', targetClassroomId } = req.body || {};
      const inputError = await validateCsvInput(req.body, organization.id);
      if (inputError) return res.status(400).json({ success: false, ...inputError });

      const { rows } = parseCsvRows(csvContent);
      if (rows.length === 0) {
        return res.status(400).json({ success: false, error: 'EMPTY_CSV', message: 'الملف فارغ أو لا يحتوي على صفوف بيانات' });
      }

      const previewRows = await buildCsvPreview(rows, organization.id);

      const validCount = previewRows.filter(row => row.isValid).length;

      return res.json({
        success: true,
        summary: {
          totalRows: rows.length,
          validCount,
          errorCount: rows.length - validCount,
          targetRole,
          targetClassroomId,
        },
        preview: previewRows,
      });
    } catch (error) {
      if (error instanceof CsvParseError) {
        return res.status(400).json({ success: false, error: 'INVALID_CSV' });
      }
      return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    }
  }
);

type ParsedImportRow = { error: string } | { email: string; fullName: string; identifier?: string };

const getImportEmailError = (email: string, seenEmails: Set<string>) => {
  if (!EMAIL_REGEX.test(email)) return `صيغة البريد الإلكتروني (${email}) غير صالحة`;
  if (seenEmails.has(email)) return `البريد (${email}) مكرر في الملف نفسه`;
  seenEmails.add(email);
  return undefined;
};

const parseImportRow = (line: string, seenEmails: Set<string>): ParsedImportRow => {
  const cols = splitCsvRow(line);
  if (cols.length < 2) return { error: 'تنسيق الصف غير صالح' };

  const [name, rawEmail, identifier] = cols;
  if (!name || !rawEmail) return { error: 'الاسم أو البريد مفقود' };

  const email = rawEmail.toLowerCase().trim();
  const error = getImportEmailError(email, seenEmails);
  if (error) return { error };

  return { email, fullName: name.trim(), identifier: identifier?.trim() };
};

const classifyImportFields = (role: 'STUDENT' | 'TEACHER', identifier: string | undefined, classroomId: string | undefined, index: number) =>
  role === 'STUDENT'
    ? { studentIdNumber: identifier || `STD-${Date.now().toString().slice(-4)}${index}`, classroomId }
    : { teacherSpecialization: identifier || 'معلم' };

type ProvisionedCsvAccount = Awaited<ReturnType<typeof provisionInstitutionAccount>>;
type ProvisioningConflict = Extract<ProvisionedCsvAccount, {
  status: 'ALREADY_MEMBER' | 'INVITATION_ALREADY_PENDING';
}>;

const isProvisioningConflict = (result: ProvisionedCsvAccount): result is ProvisioningConflict =>
  result.status === 'ALREADY_MEMBER' || result.status === 'INVITATION_ALREADY_PENDING';

const getProvisioningConflict = (result: ProvisioningConflict, email: string): string =>
  result.status === 'ALREADY_MEMBER'
    ? `البريد (${email}) موجود مسبقاً في المؤسسة`
    : 'توجد دعوة صالحة لهذا البريد في المؤسسة؛ استخدم الدعوة الحالية';

const importCsvRows = async (
  rows: string[],
  organization: Organization,
  actor: Pick<User, 'id'>,
  targetRole: 'STUDENT' | 'TEACHER',
  targetClassroomId?: string,
) => {
  const imported: unknown[] = [];
  let invitedCount = 0;
  const errors: { row: number; reason: string; uncertain?: boolean }[] = [];
  const seenEmailsInFile = new Set<string>();

  for (const [index, line] of rows.entries()) {
    try {
      const parsed = parseImportRow(line, seenEmailsInFile);
      if ('error' in parsed) {
        errors.push({ row: index + 2, reason: parsed.error });
        continue;
      }

      const { email, fullName, identifier } = parsed;
      const provisioned = await provisionInstitutionAccount({
        organizationId: organization.id,
        createdBy: actor.id,
        auditSource: 'CSV',
        email,
        fullName,
        role: targetRole,
        ...classifyImportFields(targetRole, identifier, targetClassroomId, index),
      });

      if (isProvisioningConflict(provisioned)) {
        errors.push({ row: index + 2, reason: getProvisioningConflict(provisioned, email) });
        continue;
      }
      if (provisioned.status === 'INVITED') {
        imported.push({ email, status: 'INVITED', inviteCode: provisioned.inviteCode });
        invitedCount += 1;
        continue;
      }

      // The identity is already committed. Record it as imported BEFORE email
      // delivery so an email/token failure cannot misclassify a saved account.
      const user = provisioned.user;
      const entry = {
        ...toInstitutionUserSummary(user, organization.id),
        setupDelivery: 'FAILED' as AccountSetupDelivery,
      };
      imported.push(entry);
      const setup = await issueAccountCredentialSetup({
        user,
        organization: { name: organization.name, slug: organization.slug },
      });
      entry.setupDelivery = setup.delivery;
    } catch {
      // A transaction commit can have an ambiguous outcome if the connection
      // drops. Never assert that the identity does not exist, or recommend
      // blindly retrying an uncertain row.
      errors.push({ row: index + 2, reason: 'تعذر تأكيد نتيجة الصف؛ راجع المستخدمين والدعوات قبل إعادة المحاولة', uncertain: true });
    }
  }
  return { imported, invitedCount, errors };
};

// POST /api/v1/users/import-csv (Bulk Import Students / Teachers)
csvImportRouter.post('/import-csv', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { organization, user: actor } = req;
    if (!actor) return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    if (!organization) return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP' });
    const { csvContent, targetClassroomId, targetRole = 'STUDENT' } = req.body || {};
    const inputError = await validateCsvInput(req.body, organization.id);
    if (inputError) {
      return res.status(400).json({
        success: false,
        ...inputError,
        ...(inputError.error === 'INVALID_CLASSROOM'
          ? { message: 'الشعبة المحددة غير موجودة أو لا تنطبق على الدور' } : {}),
      });
    }

    const { rows } = parseCsvRows(csvContent);
    if (rows.length === 0) {
      return res.status(400).json({ success: false, error: 'EMPTY_CSV', message: 'الملف فارغ أو لا يحتوي على صفوف بيانات' });
    }

    // Commit an immutable attempt event before any per-row provisioning.
    // Each created identity or invitation is audited with its own transaction.
    // Never turn a finished partial import into a 500 due to a post-write
    // summary audit failure; the response below remains authoritative.
    await recordAuditLog({
      organizationId: organization.id,
      userId: actor.id,
      userEmail: actor.email,
      action: 'BULK_IMPORT_REQUESTED',
      resourceType: 'UserImport',
      resourceId: 'import_' + randomUUID(),
      details: { requestedRows: rows.length, role: targetRole },
      ipAddress: req.ip,
    });
    const { imported, invitedCount, errors } = await importCsvRows(rows, organization, actor, targetRole, targetClassroomId);

    return res.json({
      success: true,
      summary: {
        totalRows: rows.length,
        importedCount: imported.length,
        createdCount: imported.length - invitedCount,
        invitedCount,
        failedCount: errors.length,
        uncertainCount: errors.filter(error => error.uncertain).length,
        partialSuccess: imported.length > 0 && errors.length > 0,
        errors,
      },
      data: imported,
    });
  } catch (error) {
    if (error instanceof CsvParseError) {
      return res.status(400).json({ success: false, error: 'INVALID_CSV' });
    }
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
