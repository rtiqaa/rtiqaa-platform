import { identity } from './identity/index.ts';
import express from 'express';
import crypto from 'crypto';
import type { User, UserRole, Organization, OrganizationMembership, ActiveContext, ContextType } from './types.ts';

// Extended Express Request with Tenant and Auth Context
export interface PlatformRequest extends express.Request {
  user?: User;
  organization?: Organization;
  activeContext?: ActiveContext;
  membership?: OrganizationMembership;
}

// Legacy persisted institutional roles are not platform permissions.
export const globalRoleOf = (user: User) => user.globalRole || (user.role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'USER');

export function organizationRoleOf(req: PlatformRequest): UserRole | undefined {
  const organizationId = req.organization?.id;
  if (!organizationId || req.activeContext?.type !== 'ORGANIZATION' || req.activeContext.organizationId !== organizationId) {
    return undefined;
  }
  if (
    req.membership?.organizationId === organizationId &&
    req.membership.status === 'ACTIVE' &&
    req.membership.role !== 'SUPER_ADMIN'
  ) {
    return req.membership.role;
  }
  if (req.activeContext.role === 'SUPER_ADMIN' && req.user?.globalRole === 'SUPER_ADMIN') {
    return 'SUPER_ADMIN';
  }
  return undefined;
}

// GUEST is only the legacy authenticated DTO role here; no user means anonymous.
export const personalUser = (user: User): User => ({
  ...user, globalRole: globalRoleOf(user), organizationId: undefined,
  role: globalRoleOf(user) === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'GUEST',
  classroomId: undefined, studentIdNumber: undefined, teacherSpecialization: undefined,
});
export const personalContext = (user: User): ActiveContext => ({
  type: 'PERSONAL', role: globalRoleOf(user), isPersonal: true,
});

// In-memory runtime ephemeral secret generated on the fly for non-production environments when AUTH_SECRET is not set
let devRuntimeSecret: string | null = null;

// Validate that AUTH_SECRET is configured in production environment (Fail-Fast)
export function assertProductionAuthSecret(): void {
  const isProduction = process.env.NODE_ENV === 'production';
  const secret = process.env.AUTH_SECRET;
  if (isProduction && (!secret || secret.trim() === '')) {
    throw new Error(
      '[FATAL SECURITY ERROR] AUTH_SECRET environment variable is missing in production. A strong cryptographic secret must be provided via environment variables.'
    );
  }
}

// Retrieve the active signing secret from environment or ephemeral in-memory generator
export function getAuthSecret(): string {
  const isProduction = process.env.NODE_ENV === 'production';
  const secret = process.env.AUTH_SECRET;

  if (isProduction) {
    if (!secret || secret.trim() === '') {
      throw new Error(
        '[FATAL SECURITY ERROR] AUTH_SECRET environment variable is missing in production. A strong cryptographic secret must be provided via environment variables.'
      );
    }
    return secret.trim();
  }

  const envSecret = secret || process.env.JWT_SECRET;
  if (envSecret && envSecret.trim() !== '') {
    return envSecret.trim();
  }

  // In development/test mode without an explicit env variable, generate an ephemeral non-static random secret in RAM
  if (!devRuntimeSecret) {
    devRuntimeSecret = crypto.randomBytes(32).toString('hex');
  }
  return devRuntimeSecret;
}

interface TokenPayload {
  uid: string;
  oid?: string;
  mid?: string;
  ctx?: ContextType;
  role: UserRole;
  email: string;
  exp: number;
  ver?: number;
}

// Generate cryptographically signed HMAC-SHA256 Token
export function generateToken(
  user: User,
  overrideOrgId?: string,
  overrideRole?: UserRole,
  overrideMembershipId?: string,
  contextType?: ContextType
): string {
  const effectiveOrgId = overrideOrgId !== undefined ? overrideOrgId : user.organizationId;
  const effectiveRole = overrideRole || user.role;
  const effectiveCtx: ContextType = contextType || (effectiveOrgId ? 'ORGANIZATION' : 'PERSONAL');

  const payload: TokenPayload = {
    uid: user.id,
    ver: user.authVersion || 0,
    oid: effectiveOrgId || undefined,
    mid: overrideMembershipId || undefined,
    ctx: effectiveCtx,
    role: effectiveRole,
    email: user.email,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days expiration
  };

  const secret = getAuthSecret();
  const payloadEncoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(payloadEncoded)
    .digest('base64url');

  return `${payloadEncoded}.${signature}`;
}

// Verify and decode HMAC-signed token
export function decodeAndVerifyToken(token: string): TokenPayload | null {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;

    const [payloadEncoded, providedSignature] = parts;
    const secret = getAuthSecret();
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(payloadEncoded)
      .digest('base64url');

    // Constant-time signature comparison to prevent timing attacks
    const sigBufferA = Buffer.from(providedSignature);
    const sigBufferB = Buffer.from(expectedSignature);

    if (sigBufferA.length !== sigBufferB.length || !crypto.timingSafeEqual(sigBufferA, sigBufferB)) {
      return null;
    }

    const jsonStr = Buffer.from(payloadEncoded, 'base64url').toString('utf-8');
    const parsed: TokenPayload = JSON.parse(jsonStr);

    // Validate payload fields and expiry (oid and mid are optional)
    if (!parsed.uid || !parsed.role || !parsed.exp) {
      return null;
    }

    if (Date.now() > parsed.exp) {
      // Token expired
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

const setPersonalAuthContext = (req: PlatformRequest, user: User): void => {
  req.user = personalUser(user);
  req.organization = undefined;
  req.activeContext = personalContext(user);
};

const isActiveTokenMembership = (membership: OrganizationMembership, user: User): boolean =>
  membership.userId === user.id &&
  membership.status === 'ACTIVE' &&
  membership.role !== 'SUPER_ADMIN';

const resolveLegacyTokenMembership = async (verified: TokenPayload, user: User): Promise<OrganizationMembership | undefined> => {
  if (!verified.oid) return undefined;
  const membership = await identity.getMembership(user.id, verified.oid);
  return membership && isActiveTokenMembership(membership, user) ? membership : undefined;
};

const resolveTokenMembership = async (verified: TokenPayload, user: User): Promise<OrganizationMembership | undefined> => {
  if (verified.mid) {
    const membership = await identity.getMembershipById(verified.mid);
    if (!membership) return undefined;
    if (!isActiveTokenMembership(membership, user)) return undefined;
    return verified.oid === membership.organizationId ? membership : undefined;
  }
  return resolveLegacyTokenMembership(verified, user);
};



const setMembershipAuthContext = (req: PlatformRequest, baseUser: User, membership: OrganizationMembership, org: Organization): void => {
  req.organization = org;
  req.membership = membership;
  req.user = {
    ...baseUser,
    globalRole: globalRoleOf(baseUser),
    organizationId: org.id,
    role: membership.role,
    classroomId: membership.classroomId,
    studentIdNumber: membership.studentIdNumber,
    teacherSpecialization: membership.teacherSpecialization,
  };
  req.activeContext = {
    type: 'ORGANIZATION',
    membershipId: membership.id,
    organizationId: org.id,
    organization: org,
    role: membership.role,
    studentProfileId: membership.studentProfileId,
    classroomId: membership.classroomId,
    isPersonal: false,
  };
};

const applyMembershipAuthContext = async (req: PlatformRequest, user: User, verified: TokenPayload): Promise<boolean> => {
  const membership = await resolveTokenMembership(verified, user);
  if (!membership) return false;
  const org = await identity.getOrganizationById(membership.organizationId);
  if (!org?.isActive) return false;
  setMembershipAuthContext(req, user, membership, org);
  return true;
};

const applySuperAdminAuthContext = async (req: PlatformRequest, baseUser: User, verified: TokenPayload): Promise<boolean> => {
  // Global platform authority, not an institutional or legacy role marker,
  // controls the cross-tenant administrative exception. Explicit USER wins.
  if (globalRoleOf(baseUser) !== 'SUPER_ADMIN' || !verified.oid) return false;
  const org = await identity.getOrganizationById(verified.oid);
  if (!org?.isActive) return false;
  req.organization = org;
  req.user = { ...baseUser, globalRole: globalRoleOf(baseUser), organizationId: org.id, role: 'SUPER_ADMIN' };
  req.activeContext = { type: 'ORGANIZATION', organizationId: org.id, organization: org, role: 'SUPER_ADMIN', isPersonal: false };
  return true;
};

const isPersonalToken = (verified: TokenPayload): boolean =>
  verified.ctx === 'PERSONAL' || (!verified.oid && !verified.mid);

const isCurrentAuthVersion = (verified: TokenPayload, user: User): boolean =>
  (verified.ver || 0) === (user.authVersion || 0);

const applyOrganizationAuthContext = async (req: PlatformRequest, user: User, verified: TokenPayload): Promise<boolean> => {
  if (await applyMembershipAuthContext(req, user, verified)) return true;
  return applySuperAdminAuthContext(req, user, verified);
};

const applyVerifiedAuthContext = async (req: PlatformRequest, verified: TokenPayload): Promise<boolean> => {
  const user = await identity.getUserById(verified.uid);
  if (!user?.isActive) return false;
  if (!isCurrentAuthVersion(verified, user)) return false;
  if (isPersonalToken(verified)) {
    setPersonalAuthContext(req, user);
    return true;
  }
  if (await applyOrganizationAuthContext(req, user, verified)) return true;
  setPersonalAuthContext(req, user);
  return true;
};

const authenticateBearerRequest = (req: PlatformRequest): Promise<boolean> => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return Promise.resolve(false);
  const verified = decodeAndVerifyToken(authHeader.substring(7).trim());
  if (!verified) return Promise.resolve(false);
  return applyVerifiedAuthContext(req, verified);
};

const findPreviewTenant = async (tenantHeader: string): Promise<Organization | undefined> =>
  (await identity.getOrganizationById(tenantHeader)) || (await identity.getOrganizationBySlug(tenantHeader));

const previewTenantHeader = (req: PlatformRequest): string => (req.headers['x-tenant-id'] || req.headers['x-tenant-slug']) as string;

const resolvePreviewTenant = async (req: PlatformRequest): Promise<void> => {
  const tenantHeader = previewTenantHeader(req);
  if (tenantHeader) {
    const org = await findPreviewTenant(tenantHeader);
    if (org) req.organization = org;
  }
  if (!req.organization && process.env.NODE_ENV !== 'production') {
    req.organization = await identity.getOrganizationBySlug('horizon');
  }
};

// Extract tenant/auth context, preserving personal -> membership -> super-admin fallback order.
export const platformAuthMiddleware = async (
  req: PlatformRequest,
  res: express.Response,
  next: express.NextFunction
) => {
  try {
    if (await authenticateBearerRequest(req)) return next();
    await resolvePreviewTenant(req);
    return next();
  } catch {
    return res.status(503).json({ success: false, error: 'IDENTITY_DATABASE_UNAVAILABLE' });
  }
};

// Guard: Require authenticated user (Identity check)
export const requireAuth = (
  req: PlatformRequest,
  res: express.Response,
  next: express.NextFunction
) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: 'UNAUTHORIZED',
      message: 'Authentication required. Please sign in.',
    });
  }
  next();
};

// Guard: Require active organization membership (Tenant boundary check)
export const requireOrg = (
  req: PlatformRequest,
  res: express.Response,
  next: express.NextFunction
) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      error: 'UNAUTHORIZED',
      message: 'Authentication required. Please sign in.',
    });
  }
  if (!req.organization || !req.user.organizationId || req.user.role === 'PENDING' || req.user.role === 'GUEST') {
    return res.status(403).json({
      success: false,
      error: 'NO_ORGANIZATION_MEMBERSHIP',
      message: 'يتطلب هذا الإجراء الانضمام إلى مدرسة أو مؤسسة تعليمية أولاً.',
    });
  }
  next();
};

// Guard: Require specific user roles
export const requireRoles = (allowedRoles: UserRole[]) => {
  return (req: PlatformRequest, res: express.Response, next: express.NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'UNAUTHORIZED',
        message: 'Authentication required.',
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: 'Insufficient permissions for this resource.',
      });
    }

    next();
  };
};
