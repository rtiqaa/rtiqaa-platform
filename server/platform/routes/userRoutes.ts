import { identity } from '../identity/index.ts';
import type { IdentityConnection } from '../identity/postgresRepository.ts';
import { hasStudentEnrollmentDependency, institutionMembershipDependencyError } from './institutionMembershipDependencies.ts';
import { recordAuditLog } from '../auditLogPersistence.ts';
import express from 'express';
import type { PlatformRequest } from '../auth.ts';
import { requireAuth, requireOrg, requireRoles } from '../auth.ts';
import type { User, UserRole } from '../types.ts';
import { sanitizeString } from '../security.ts';
import { credentialStatusOf } from '../credentialStatus.ts';
import { toInstitutionUserSummary } from './institutionUserSummary.ts';
import { parseInstitutionUserDirectoryQuery } from './institutionUserDirectoryQuery.ts';
import { issueAccountCredentialSetup } from '../accountCredentialSetup.ts';
import { csvImportRouter } from './csvImportRoutes.ts';
import { provisionInstitutionAccount } from './institutionAccountProvisioning.ts';

export const userRouter = express.Router();

// All routes in this router operate on institution-owned users.
// Account-only and global sessions require an active institution.
userRouter.use(requireAuth, requireOrg);

const MEMBERSHIP_ROLES: UserRole[] = ['ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const countDirectoryPages = (total: number, pageSize: number) =>
  Math.max(1, Math.ceil(total / pageSize));

const filterUnpaginatedInstitutionUsers = (users: User[], classroomId?: string, search?: string): User[] => {
  const classroomUsers = classroomId ? users.filter(user => user.classroomId === classroomId) : users;
  if (!search) return classroomUsers;
  return classroomUsers.filter(user =>
    [user.fullName, user.email, user.studentIdNumber]
      .some(value => value?.toLowerCase().includes(search)));
};

const loadPaginatedInstitutionUsers = async (
  organizationId: string,
  role: UserRole | undefined,
  classroomId: string | undefined,
  search: string | undefined,
  page: number,
  pageSize: number,
) => {
  const firstPage = await identity.getUsersByOrg(organizationId, role, {
    classroomId, search, limit: pageSize, offset: (page - 1) * pageSize,
  });
  const currentPage = Math.min(page, countDirectoryPages(firstPage.total, pageSize));
  const users = currentPage === page
    ? firstPage.users
    : (await identity.getUsersByOrg(organizationId, role, {
        classroomId, search, limit: pageSize, offset: (currentPage - 1) * pageSize,
      })).users;
  return { users, total: firstPage.total, currentPage };
};

// GET /api/v1/users (Filter by role, classroom, search)
userRouter.get('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { organization } = req;
    if (!organization) return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP' });
    const directoryQuery = parseInstitutionUserDirectoryQuery(req.query);
    if (!directoryQuery.ok) {
      return res.status(400).json({ success: false, error: directoryQuery.error });
    }
    const { role, classroomId, search, paginationRequested, page, pageSize } = directoryQuery;

    let users: User[];
    let total: number;
    let currentPage = page;
    if (paginationRequested) {
      const result = await loadPaginatedInstitutionUsers(organization.id, role, classroomId, search, page, pageSize);
      users = result.users;
      total = result.total;
      currentPage = result.currentPage;
    } else {
      users = filterUnpaginatedInstitutionUsers(await identity.getUsersByOrg(organization.id, role), classroomId, search);
      total = users.length;
    }

    const totalPages = countDirectoryPages(total, pageSize);
    return res.json({
      success: true,
      data: users.map((u) => toInstitutionUserSummary(u, organization.id)),
      ...(paginationRequested ? { pagination: { page: currentPage, pageSize, total, totalPages } } : {}),
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

const isInvalidNewUserClassroom = async (classroomId: unknown, organizationId: string) => {
  if (!classroomId) return false;
  return typeof classroomId !== 'string' || !(await identity.isClassroomInOrg(classroomId, organizationId));
};

const sanitizeOptionalUserField = (value: unknown) => value ? sanitizeString(value) : undefined;

const readNewInstitutionUser = (body: Record<string, unknown> | null | undefined) => {
  const { email, fullName: rawName, role, studentIdNumber, teacherSpecialization, classroomId: rawClassroomId } = body ?? {};
  const fullName = sanitizeString(rawName);
  return {
    hasRequiredFields: [email, fullName, role].every(Boolean),
    email: sanitizeString(email).toLowerCase(),
    role: role as UserRole,
    fullName,
    studentIdNumber: sanitizeOptionalUserField(studentIdNumber),
    teacherSpecialization: sanitizeOptionalUserField(teacherSpecialization),
    rawClassroomId,
    classroomId: typeof rawClassroomId === 'string' ? rawClassroomId : undefined,
  };
};

const validateNewInstitutionUser = async (
  { hasRequiredFields, rawClassroomId, ...account }: ReturnType<typeof readNewInstitutionUser>,
  organizationId: string,
) => {
  if (!hasRequiredFields) {
    return { ok: false as const, error: 'MISSING_FIELDS', message: 'الاسم والبريد والدور مطلوبين' };
  }
  if (!EMAIL_REGEX.test(account.email)) {
    return { ok: false as const, error: 'INVALID_EMAIL', message: 'صيغة البريد الإلكتروني غير صحيحة' };
  }
  if (!MEMBERSHIP_ROLES.includes(account.role)) {
    return { ok: false as const, error: 'INVALID_ROLE', message: 'الدور المحدد غير صالح' };
  }
  // Institutional metadata must never travel from a prior form role into another role.
  if ((account.role !== 'STUDENT' && (rawClassroomId || account.studentIdNumber))
      || (account.role !== 'TEACHER' && account.teacherSpecialization)) {
    return { ok: false as const, error: 'ROLE_FIELDS_MISMATCH', message: 'البيانات الأكاديمية لا تطابق الدور المحدد' };
  }
  if (await isInvalidNewUserClassroom(rawClassroomId, organizationId)) {
    return { ok: false as const, error: 'INVALID_CLASSROOM', message: 'الشعبة الدراسية غير موجودة في المؤسسة' };
  }
  return { ok: true as const, account };
};

type ExistingAccountResult = Exclude<Awaited<ReturnType<typeof provisionInstitutionAccount>>, { status: 'CREATED' }>;

const respondToExistingAccount = (res: express.Response, email: string, provisioned: ExistingAccountResult) => {
  if (provisioned.status === 'ALREADY_MEMBER') {
    return res.status(400).json({ success: false, error: 'EMAIL_EXISTS', message: 'البريد الإلكتروني مسجل مسبقاً في هذه المؤسسة' });
  }
  if (provisioned.status === 'INVITATION_ALREADY_PENDING') {
    return res.status(409).json({
      success: false, error: 'INVITATION_ALREADY_PENDING',
      message: 'توجد دعوة صالحة لهذا المستخدم في المؤسسة؛ استخدم رابطها الموجود.',
    });
  }
  return res.status(202).json({
    success: true,
    data: { email, status: 'INVITED', inviteCode: provisioned.inviteCode },
  });
};

const resolveUserAdminContext = ({ organization, user: actor }: PlatformRequest) => {
  if (!actor) return { ok: false as const, status: 401, error: 'UNAUTHORIZED' };
  if (!organization) return { ok: false as const, status: 403, error: 'NO_ORGANIZATION_MEMBERSHIP' };
  return { ok: true as const, organization, actor };
};

// POST /api/v1/users (Create teacher / student / admin)
userRouter.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const context = resolveUserAdminContext(req);
    if (!context.ok) return res.status(context.status).json({ success: false, error: context.error });
    const { organization, actor } = context;
    const accountInput = readNewInstitutionUser(req.body);
    const input = await validateNewInstitutionUser(accountInput, organization.id);
    if (!input.ok) {
      return res.status(400).json({ success: false, error: input.error, message: input.message });
    }
    const { account } = input;
    const provisioned = await provisionInstitutionAccount({
      ...account,
      organizationId: organization.id,
      createdBy: actor.id,
      auditSource: 'MANUAL',
    });
    if (provisioned.status !== 'CREATED') return respondToExistingAccount(res, account.email, provisioned);
    const user = provisioned.user;

    // The account and its durable CREATE_USER event were committed together
    // by institutionAccountProvisioning, before attempting email delivery.
    const setup = await issueAccountCredentialSetup({
      user,
      organization: { name: organization.name, slug: organization.slug },
    });

    return res.json({
      success: true,
      data: toInstitutionUserSummary(user, organization.id),
      setupDelivery: setup.delivery,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// Bulk CSV preview and import are isolated from the institutional user lifecycle routes.
userRouter.use(csvImportRouter);

// POST /api/v1/users/:id/account-setup (Resend first-password setup link)
userRouter.post(
  '/:id/account-setup',
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const context = resolveUserAdminContext(req);
      if (!context.ok) return res.status(context.status).json({ success: false, error: context.error });
      const { organization, actor } = context;
      const { id } = req.params;
      const orgId = organization.id;
      const target = await identity.getUserById(id, orgId);
      if (!target) {
        return res.status(404).json({ success: false, error: 'USER_NOT_FOUND', message: 'المستخدم غير موجود في هذه المؤسسة' });
      }

      if (target.globalAccountActive === false) {
        return res.status(409).json({ success: false, error: 'GLOBAL_ACCOUNT_INACTIVE', message: 'الحساب العالمي معطل؛ إعداد الدخول لا يفعله' });
      }
      if (credentialStatusOf(target) === 'READY') {
        return res.status(409).json({ success: false, error: 'CREDENTIAL_ALREADY_READY', message: 'الحساب جاهز لتسجيل الدخول بالفعل' });
      }

      // Log the authorized request BEFORE generating a token or calling an
      // external email provider; do not falsely audit that email was delivered.
      await recordAuditLog({
        organizationId: orgId,
        userId: actor.id,
        userEmail: actor.email,
        action: 'RESEND_ACCOUNT_SETUP',
        resourceType: 'User',
        resourceId: target.id,
        details: { event: 'REQUESTED', credentialStatus: credentialStatusOf(target) },
        ipAddress: req.ip,
      });
      const setup = await issueAccountCredentialSetup({
        user: target,
        organization: { name: organization.name, slug: organization.slug },
      });

      return res.json({
        success: true,
        data: {
          credentialStatus: setup.credentialStatus,
          delivery: setup.delivery,
        },
      });
    } catch {
      return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    }
  }
);

const ACCOUNT_OWNED_FIELDS = [
  'email', 'fullName', 'phone', 'passwordHash', 'authProviders', 'googleId',
  'emailVerified', 'phoneVerified', 'avatarUrl', 'timezone',
];

const validateMembershipUpdate = async (body: Partial<User>, id: string, actorId: string, organizationId: string, currentRole: UserRole) => {
  const { role, classroomId, isActive } = body;
  if (ACCOUNT_OWNED_FIELDS.some(field => Object.hasOwn(body, field))) {
    return {
      error: 'IDENTITY_FIELD_REQUIRES_OWNER_VERIFICATION',
      message: 'Tenant administrators may update membership fields only.',
    };
  }
  if (id === actorId && role !== undefined && role !== currentRole) {
    return { error: 'CANNOT_CHANGE_OWN_ROLE', message: 'لا يمكن تغيير دورك المؤسسي من حسابك الحالي' };
  }
  if (id === actorId && isActive === false) {
    return { error: 'CANNOT_DEACTIVATE_SELF', message: 'لا يمكنك تعطيل حسابك الخاص' };
  }
  if (role !== undefined && !MEMBERSHIP_ROLES.includes(role)) return { error: 'INVALID_ROLE' };
  // Classroom membership is student-specific. Teaching assignments use SIS
  // and the academic structure instead of overloading the student classroom.
  const effectiveRole = role ?? currentRole;
  if (classroomId !== undefined && typeof classroomId !== 'string') {
    return { error: 'INVALID_CLASSROOM', message: 'معرّف الشعبة غير صالح' };
  }
  if ((classroomId !== undefined && effectiveRole !== 'STUDENT')
      || (body.studentIdNumber !== undefined && effectiveRole !== 'STUDENT')
      || (body.teacherSpecialization !== undefined && effectiveRole !== 'TEACHER')) {
    return { error: 'ROLE_FIELDS_MISMATCH', message: 'البيانات الأكاديمية لا تطابق دور العضوية المحدد' };
  }
  // Do not coerce strings like "false" into an active membership.
  if (isActive !== undefined && typeof isActive !== 'boolean') return { error: 'INVALID_ACTIVE_STATUS' };
  if (classroomId && !(await identity.isClassroomInOrg(classroomId, organizationId))) {
    return { error: 'INVALID_CLASSROOM', message: 'الشعبة الدراسية غير صالحة' };
  }
  return null;
};

const membershipUpdatesFromBody = (body: Partial<User>, currentRole: UserRole): Partial<User> => {
  const updates: Partial<User> = {};
  if (body.studentIdNumber !== undefined) updates.studentIdNumber = sanitizeString(body.studentIdNumber);
  if (body.teacherSpecialization !== undefined) updates.teacherSpecialization = sanitizeString(body.teacherSpecialization);
  if (body.classroomId !== undefined) updates.classroomId = body.classroomId.trim() || undefined;
  if (body.isActive !== undefined) updates.isActive = body.isActive;
  if (body.role !== undefined) {
    updates.role = body.role;
    if (body.role !== currentRole) {
      // Clear role-owned metadata deterministically during a permitted role
      // migration. A request for another role's metadata is rejected above.
      if (body.role !== 'STUDENT') {
        updates.classroomId = undefined;
        updates.studentIdNumber = undefined;
      }
      if (body.role !== 'TEACHER') {
        updates.teacherSpecialization = undefined;
      }
    }
  }
  return updates;
};

const prepareMembershipUpdate = async (
  body: Partial<User> | null | undefined,
  id: string,
  actorId: string,
  organizationId: string,
) => {
  const existingUser = await identity.getUserById(id, organizationId);
  if (!existingUser) {
    return {
      ok: false as const, status: 404,
      error: { error: 'USER_NOT_FOUND', message: 'المستخدم غير موجود في هذه المؤسسة' },
    };
  }
  const updatesBody = body ?? {};
  const membership = await identity.getMembership(id, organizationId);
  if (!membership) {
    return { ok: false as const, status: 404, error: { error: 'USER_NOT_FOUND' } };
  }
  // A claimed SIS dossier must remain attached to a student membership.
  // Role migration is owned by the SIS workflow, which can update academic links.
  if (membership.studentProfileId && updatesBody.role !== undefined && updatesBody.role !== membership.role) {
    return {
      ok: false as const, status: 409,
      error: {
        error: 'SIS_LINK_REQUIRES_UNLINK',
        message: 'العضوية مرتبطة بسجل طالب أكاديمي؛ أكمل تغيير الصفة من شؤون الطلاب أولًا',
      },
    };
  }
  if (updatesBody.isActive !== undefined && !['ACTIVE', 'SUSPENDED'].includes(membership.status)) {
    return {
      ok: false as const, status: 409,
      error: { error: 'MEMBERSHIP_TRANSITION_REQUIRED', message: 'العضوية قيد الموافقة أو الدعوة؛ لا يمكن تفعيلها من هذه الشاشة' },
    };
  }
  if (updatesBody.isActive === true && !(await identity.getUserById(id))?.isActive) {
    return {
      ok: false as const, status: 409,
      error: { error: 'GLOBAL_ACCOUNT_INACTIVE', message: 'الحساب العالمي غير نشط؛ لا يمكن تفعيله من إدارة المؤسسة' },
    };
  }
  const error = await validateMembershipUpdate(updatesBody, id, actorId, organizationId, existingUser.role);
  if (error) return { ok: false as const, status: 400, error };
  return { ok: true as const, updates: membershipUpdatesFromBody(updatesBody, existingUser.role) };
};

// Serialize administrative membership mutations within each process. PostgreSQL
// additionally locks the institution row to preserve the last-admin invariant
// across concurrent server instances. No transaction or schema is created here.
const institutionMutationTails = new Map<string, Promise<void>>();

const withInstitutionMembershipMutation = async <T>(
  organizationId: string,
  actorId: string,
  work: (connection?: IdentityConnection) => Promise<T>,
): Promise<T> => {
  const previous = institutionMutationTails.get(organizationId);
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  institutionMutationTails.set(organizationId, current);
  if (previous) await previous;
  try {
    return await identity.transaction(async connection => {
      if (connection) {
        // The same row is locked for all members in this institution.
        await connection.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [organizationId]);
      }
      return work(connection);
    }, organizationId, actorId);
  } finally {
    release();
    if (institutionMutationTails.get(organizationId) === current) institutionMutationTails.delete(organizationId);
  }
};

const wouldLoseLastActiveAdmin = async (
  organizationId: string,
  target: User,
  changes: { remove?: boolean; role?: UserRole; isActive?: boolean },
): Promise<boolean> => {
  const removesAdminAccess = changes.remove || changes.isActive === false
    || (changes.role !== undefined && changes.role !== 'ORG_ADMIN');
  if (target.role !== 'ORG_ADMIN' || !target.isActive || !removesAdminAccess) return false;
  const activeAdmins = await identity.getUsersByOrg(organizationId, 'ORG_ADMIN');
  return !activeAdmins.some(admin => admin.id !== target.id && admin.isActive);
};

const lastAdminConflict = () => ({
  success: false,
  error: 'LAST_ACTIVE_ORG_ADMIN',
  message: 'لا يمكن إزالة أو تعطيل آخر مسؤول نشط في المؤسسة. أضف مسؤولًا نشطًا آخر أولًا.',
});

// PUT /api/v1/users/:id
userRouter.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const context = resolveUserAdminContext(req);
    if (!context.ok) return res.status(context.status).json({ success: false, error: context.error });
    const { organization, actor } = context;
    const { id } = req.params;
    const result = await withInstitutionMembershipMutation(organization.id, actor.id, async connection => {
      if (connection) await connection.query(
        'SELECT id FROM organization_memberships WHERE organization_id=$1 AND user_id=$2 FOR UPDATE',
        [organization.id, id],
      );
      const input = await prepareMembershipUpdate(req.body, id, actor.id, organization.id);
      if (!input.ok) return { status: input.status, body: { success: false, ...input.error } };
      const { updates } = input;
      const target = await identity.getUserById(id, organization.id);
      if (!target) return { status: 404, body: { success: false, error: 'USER_NOT_FOUND' } };
      // SIS owns student placement. A classroom edit in this generic directory
      // must not diverge from an existing enrollment (including history).
      if (Object.hasOwn(updates, 'classroomId') && updates.classroomId !== target.classroomId
          && await hasStudentEnrollmentDependency(organization.id, id, connection)) {
        return {
          status: 409,
          body: {
            success: false,
            error: 'SIS_PLACEMENT_REQUIRES_ENROLLMENT_UPDATE',
            message: 'للطالب قيد أكاديمي؛ عدّل الشعبة من شؤون الطلاب حتى تبقى سجلات القيد والعضوية متطابقة',
          },
        };
      }
      if (updates.role !== undefined && updates.role !== target.role) {
        const academicConflict = await institutionMembershipDependencyError(organization.id, id, connection);
        if (academicConflict) return { status: 409, body: { success: false, ...academicConflict } };
      }
      if (await wouldLoseLastActiveAdmin(organization.id, target, updates)) {
        return { status: 409, body: lastAdminConflict() };
      }
      const updated = await identity.updateUser(id, organization.id, updates);
      if (!updated) return { status: 404, body: { success: false, error: 'USER_NOT_FOUND' } };
      await recordAuditLog({
        organizationId: organization.id,
        userId: actor.id,
        userEmail: actor.email,
        action: 'UPDATE_USER',
        resourceType: 'User',
        resourceId: id,
        // Audit the fields and authorization changes, not personal academic IDs
        // or free-form specialization text.
        details: {
          changedFields: Object.keys(updates),
          ...(updates.role !== undefined ? { newRole: updates.role } : {}),
          ...(updates.isActive !== undefined ? { membershipActive: updates.isActive } : {}),
        },
        ipAddress: req.ip,
      }, connection);
      return { status: 200, body: { success: true, data: toInstitutionUserSummary(updated, organization.id) } };
    });
    return res.status(result.status).json(result.body);
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// DELETE /api/v1/users/:id: revoke only this tenant's membership.
userRouter.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const context = resolveUserAdminContext(req);
    if (!context.ok) return res.status(context.status).json({ success: false, error: context.error });
    const { organization, actor } = context;
    const { id } = req.params;
    if (id === actor.id) {
      return res.status(400).json({ success: false, error: 'CANNOT_DELETE_SELF', message: 'لا يمكنك إزالة عضويتك بنفسك' });
    }
    const result = await withInstitutionMembershipMutation(organization.id, actor.id, async connection => {
      if (connection) await connection.query(
        'SELECT id FROM organization_memberships WHERE organization_id=$1 AND user_id=$2 FOR UPDATE',
        [organization.id, id],
      );
      const target = await identity.getUserById(id, organization.id);
      if (!target) return {
        status: 404,
        body: { success: false, error: 'USER_NOT_FOUND', message: 'المستخدم غير موجود في هذه المؤسسة' },
      };
      const membership = await identity.getMembership(id, organization.id);
      if (membership?.studentProfileId) {
        return {
          status: 409,
          body: {
            success: false,
            error: 'SIS_LINK_REQUIRES_UNLINK',
            message: 'هذا الحساب مرتبط بملف طالب أكاديمي؛ افصل الارتباط من شؤون الطلاب قبل إزالة العضوية',
          },
        };
      }
      const academicConflict = await institutionMembershipDependencyError(organization.id, id, connection);
      if (academicConflict) return { status: 409, body: { success: false, ...academicConflict } };
      if (await wouldLoseLastActiveAdmin(organization.id, target, { remove: true })) {
        return { status: 409, body: lastAdminConflict() };
      }
      const deleted = await identity.deleteUser(id, organization.id);
      if (!deleted) return {
        status: 404,
        body: { success: false, error: 'USER_NOT_FOUND', message: 'المستخدم غير موجود في هذه المؤسسة' },
      };
      await recordAuditLog({
        organizationId: organization.id,
        userId: actor.id,
        userEmail: actor.email,
        action: 'DELETE_USER',
        resourceType: 'User',
        resourceId: id,
        details: { membershipOnly: true },
        ipAddress: req.ip,
      }, connection);
      return { status: 200, body: { success: true, message: 'تمت إزالة العضوية المؤسسية دون حذف الحساب العالمي' } };
    });
    return res.status(result.status).json(result.body);
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
