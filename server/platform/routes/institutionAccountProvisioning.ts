import { identity } from '../identity/index.ts';
import type { Invitation, User, UserRole } from '../types.ts';
import { generateInviteCode } from '../security.ts';
import { recordAuditLog } from '../auditLogPersistence.ts';
import type { IdentityConnection } from '../identity/postgresRepository.ts';

/** Shared persistence decision for manual and bulk institution provisioning. */
export interface InstitutionAccountInput {
  organizationId: string;
  createdBy: string;
  /** Trusted server-side origin; never read from the request body. */
  auditSource?: 'MANUAL' | 'CSV';
  email: string;
  fullName: string;
  role: UserRole;
  studentIdNumber?: string;
  teacherSpecialization?: string;
  classroomId?: string;
}

export type InstitutionAccountResult =
  | { status: 'ALREADY_MEMBER' }
  | { status: 'INVITATION_ALREADY_PENDING' }
  | { status: 'INVITED'; inviteCode: string }
  | { status: 'CREATED'; user: User };

// Development/test adapter has no SQL transaction. Serialize the same
// global email in-process so concurrent HTTP handlers cannot interleave reads.
const memoryEmailTails = new Map<string, Promise<void>>();

async function serializeMemoryEmail<T>(email: string, work: () => Promise<T>): Promise<T> {
  const previous = memoryEmailTails.get(email);
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  memoryEmailTails.set(email, current);
  if (previous) await previous;
  try {
    return await work();
  } finally {
    release();
    if (memoryEmailTails.get(email) === current) memoryEmailTails.delete(email);
  }
}

const withInstitutionAccountEmailLock = <T>(
  email: string,
  organizationId: string,
  userId: string,
  work: (connection?: IdentityConnection) => Promise<T>,
): Promise<T> => identity.transaction(async (connection) => {
  if (!connection) return serializeMemoryEmail(email, () => work(undefined));
  await connection.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0::bigint))', [email]);
  return work(connection);
}, organizationId, userId);

export interface InstitutionInvitationInput {
  organizationId: string;
  createdBy: string;
  actorEmail?: string;
  ipAddress?: string;
  email: string;
  role: UserRole;
  fullName?: string;
  classroomId?: string;
  teacherSpecialization?: string;
  studentIdNumber?: string;
  expiresAt: string;
}

export type InstitutionInvitationResult =
  | { status: 'ALREADY_MEMBER' }
  | { status: 'INVITATION_ALREADY_PENDING' }
  | { status: 'CREATED'; invitation: Invitation };

export const createInstitutionInvitation = (
  input: InstitutionInvitationInput,
): Promise<InstitutionInvitationResult> => {
  const email = input.email.trim().toLowerCase();
  return withInstitutionAccountEmailLock(email, input.organizationId, input.createdBy, async (connection) => {
    const scoped = await identity.findUserByEmail(email, input.organizationId);
    if (scoped) return { status: 'ALREADY_MEMBER' };

    const pending = await identity.getPendingInvitationsByEmail(email);
    if (pending.some((invitation) => invitation.organizationId === input.organizationId)) {
      return { status: 'INVITATION_ALREADY_PENDING' };
    }

    const invitation = await identity.createInvitation({
      organizationId: input.organizationId,
      email,
      role: input.role,
      inviteCode: generateInviteCode(),
      fullName: input.fullName,
      classroomId: input.classroomId,
      teacherSpecialization: input.teacherSpecialization,
      studentIdNumber: input.studentIdNumber,
      createdBy: input.createdBy,
      expiresAt: input.expiresAt,
    });
    await recordAuditLog({
      organizationId: input.organizationId,
      userId: input.createdBy,
      userEmail: input.actorEmail,
      action: 'CREATE_INVITATION',
      resourceType: 'Invitation',
      resourceId: invitation.id,
      details: { role: input.role, source: 'DIRECT' },
      ipAddress: input.ipAddress,
    }, connection);
    return { status: 'CREATED', invitation };
  });
};

/**
 * Decision and persistence are atomic for PostgreSQL callers, including
 * multiple server instances. Advisory lock is transaction-scoped and keyed by
 * normalized global email, not the tenant (one user identity can join many
 * organizations). Email delivery must run AFTER this function returns.
 */
export const provisionInstitutionAccount = (input: InstitutionAccountInput): Promise<InstitutionAccountResult> => {
  const email = input.email.trim().toLowerCase();
  return withInstitutionAccountEmailLock(email, input.organizationId, input.createdBy, async (connection) => {
    const scoped = await identity.findUserByEmail(email, input.organizationId);
    if (scoped) return { status: 'ALREADY_MEMBER' };

    const pending = await identity.getPendingInvitationsByEmail(email);
    if (pending.some((invitation) => invitation.organizationId === input.organizationId)) {
      return { status: 'INVITATION_ALREADY_PENDING' };
    }

    const global = await identity.findUserByEmail(email);
    if (global) {
      const invitation = await identity.createInvitation({
        organizationId: input.organizationId,
        email,
        role: input.role,
        inviteCode: generateInviteCode(),
        fullName: input.fullName,
        studentIdNumber: input.studentIdNumber,
        teacherSpecialization: input.teacherSpecialization,
        classroomId: input.classroomId,
        createdBy: input.createdBy,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
      await recordAuditLog({
        organizationId: input.organizationId,
        userId: input.createdBy,
        action: 'CREATE_INVITATION',
        resourceType: 'Invitation',
        resourceId: invitation.id,
        details: { role: input.role, source: input.auditSource ?? 'MANUAL', existingGlobalAccount: true },
      }, connection);
      return { status: 'INVITED', inviteCode: invitation.inviteCode };
    }

    const user = await identity.createUser({
      organizationId: input.organizationId,
      email,
      fullName: input.fullName,
      role: input.role,
      studentIdNumber: input.studentIdNumber,
      teacherSpecialization: input.teacherSpecialization,
      classroomId: input.classroomId,
      isActive: true,
    });
    await recordAuditLog({
      organizationId: input.organizationId,
      userId: input.createdBy,
      action: 'CREATE_USER',
      resourceType: 'User',
      resourceId: user.id,
      details: { role: input.role, source: input.auditSource ?? 'MANUAL' },
    }, connection);
    return { status: 'CREATED', user };
  });
};
