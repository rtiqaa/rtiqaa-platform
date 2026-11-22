import type { PlatformRequest } from '../auth.ts';
import type { Organization, User } from '../types.ts';

/** Academic handlers run behind the parent authentication and tenant-context guards. */
export const academicUser = (req: PlatformRequest): User => {
  if (!req.user) throw new Error('ACADEMIC_AUTH_CONTEXT_MISSING');
  return req.user;
};

export const academicOrganization = (req: PlatformRequest): Organization => {
  if (!req.organization || !req.user || req.user.organizationId !== req.organization.id) {
    throw new Error('ACADEMIC_ORGANIZATION_CONTEXT_MISSING');
  }
  return req.organization;
};
