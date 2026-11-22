import type { User } from '../types.ts';
import { credentialStatusOf } from '../credentialStatus.ts';

/**
 * Allowlisted institutional user view. Never serialize the full identity:
 * passwordHash, authVersion, OAuth identifiers and provider details are
 * account-owned credentials, even when a tenant administrator created it.
 */
export function toInstitutionUserSummary(user: User, organizationId: string) {
  return {
    id: user.id,
    organizationId,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    avatarUrl: user.avatarUrl,
    phone: user.phone,
    studentIdNumber: user.studentIdNumber,
    teacherSpecialization: user.teacherSpecialization,
    classroomId: user.classroomId,
    isActive: user.isActive,
    membershipStatus: user.membershipStatus,
    globalAccountActive: user.globalAccountActive,
    credentialStatus: credentialStatusOf(user),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
