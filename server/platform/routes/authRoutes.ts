import { identity } from '../identity/index.ts';
import express from 'express';
import { db } from '../db.ts';
import type { PlatformRequest } from '../auth.ts';
import { generateToken, requireAuth, requireOrg, requireRoles, globalRoleOf, personalUser, personalContext } from '../auth.ts';
import {
  createRateLimiter,
  hashPassword,
  verifyPassword,
  hashOtp,
  verifyOtp,
  generateSecureToken,
  tokenLookupHash,
  validatePasswordStrength,
  isValidEmail,
  sanitizeString,
} from '../security.ts';
import { normalizePhoneNumber } from '../smsService.ts';
import { otpDeliveryRouter } from './otpDeliveryRoutes.ts';
import {
  buildGoogleAuthUrl,
  exchangeGoogleCodeForProfile,
  verifyGoogleIdToken,
  generateOAuthState,
  parseOAuthStateFlowId,
  oauthStateMatchesCookie,
  getGoogleOAuthCredentials,
  type GoogleProfile,
} from '../googleAuth.ts';
import { emailService } from '../emailService.ts';
import { isISOCountryCode, isIanaTimeZone, LEGACY_COUNTRY_TIMEZONES } from '../../../src/shared/regions.ts';
import type { UserRole, AuthProviderType, User } from '../types.ts';
import { createInstitutionInvitation } from './institutionAccountProvisioning.ts';
import { recordAuditLog } from '../auditLogPersistence.ts';
import type { IdentityConnection } from '../identity/postgresRepository.ts';

export const authRouter = express.Router();

// Rate limiters for security
const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  message: 'تم تجاوز عدد محاولات تسجيل الدخول المسموح بها، يرجى المحاولة بعد قليل.',
});

const registerLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  maxRequests: 20,
  message: 'تم تجاوز عدد عمليات التسجيل المسموح بها من هذا العنوان، يرجى المحاولة لاحقاً.',
});

const forgotPasswordLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  maxRequests: 10,
  message: 'تم تجاوز الحد الأقصى لطلب استعادة كلمة المرور، يرجى المحاولة لاحقاً.',
});

// Limit repeated ownership emails even for authenticated sessions.
const emailVerificationSendLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  maxRequests: 6,
  message: 'تم تجاوز الحد الأقصى لطلب تأكيد البريد، يرجى المحاولة لاحقاً.',
});

const emailVerificationConfirmLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  message: 'تم تجاوز عدد محاولات تأكيد البريد، يرجى المحاولة بعد قليل.',
});

const inviteLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  maxRequests: 50,
  message: 'تم تجاوز الحد الأقصى لإرسال الدعوات، يرجى المحاولة لاحقاً.',
});

const acceptInviteLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  message: 'تم تجاوز عدد محاولات قبول الدعوة، يرجى المحاولة بعد قليل.',
});

const verifyInviteLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  message: 'تم تجاوز عدد محاولات التحقق من الدعوة، يرجى المحاولة بعد قليل.',
});

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

function applicationOrigin(req: express.Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    const url = new URL(configured);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('INVALID_APP_URL');
    }
    if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) {
      throw new Error('INSECURE_APP_URL');
    }
    const allowed = new Set([url.origin]);
    for (const value of (process.env.APP_ALLOWED_ORIGINS || '').split(',').map((item) => item.trim()).filter(Boolean)) {
      const candidate = new URL(value);
      if (!['http:', 'https:'].includes(candidate.protocol) || candidate.username || candidate.password || candidate.origin !== value.replace(/\/$/, '')) {
        throw new Error('INVALID_APP_ALLOWED_ORIGINS');
      }
      if (process.env.NODE_ENV === 'production' && candidate.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(candidate.hostname)) throw new Error('INSECURE_APP_ALLOWED_ORIGIN');
      allowed.add(candidate.origin);
    }
    const headerOrigin = req.get('origin');
    const refererOrigin = (() => {
      try { return req.get('referer') ? new URL(req.get('referer')!).origin : undefined; } catch { return undefined; }
    })();
    const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
    const hostOrigin = req.get('host') ? `${protocol}://${req.get('host')}` : undefined;
    return [headerOrigin, refererOrigin, hostOrigin].find((origin) => origin && allowed.has(origin)) || url.origin;
  }
  const host = req.get('host') || '';
  const hostname = host.split(':')[0].toLowerCase();
  if (!['127.0.0.1', 'localhost'].includes(hostname)) throw new Error('APP_URL_REQUIRED');
  const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  return `${protocol}://${host}`;
}

function oauthCookieName(flowId: string) {
  return `rtiqa_oauth_${flowId}`;
}

function getCookie(req: express.Request, name: string): string | undefined {
  for (const item of (req.headers.cookie || '').split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0) continue;
    if (item.slice(0, separator).trim() === name) return decodeURIComponent(item.slice(separator + 1).trim());
  }
  return undefined;
}

function oauthCookie(value: string, flowId: string, origin: string, clear = false) {
  const secure = new URL(origin).protocol === 'https:';
  return `${oauthCookieName(flowId)}=${clear ? '' : encodeURIComponent(value)}; Path=/api/v1/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : Math.floor(OAUTH_STATE_TTL_MS / 1000)}${secure ? '; Secure' : ''}`;
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (character) =>
    ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' })[character]!,
  );
}

function oauthPopupResponse(res: express.Response, targetOrigin: string, payload: Record<string, unknown>) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  return res.send(`<!doctype html><html><body><script>if(window.opener){window.opener.postMessage(${safeInlineJson(payload)},${safeInlineJson(targetOrigin)});window.close();}</script></body></html>`);
}

function invalidOAuthStateResponse(req: express.Request, res: express.Response, flowId: string | undefined, isPopup: boolean) {
  if (isPopup && flowId) {
    try {
      return oauthPopupResponse(res.status(400), applicationOrigin(req), {
        type: 'GOOGLE_AUTH_ERROR', error: 'INVALID_OAUTH_STATE', flowId,
      });
    } catch {
      // Preserve the generic JSON response if a trusted popup origin cannot be resolved.
    }
  }
  return res.status(400).json({ success: false, error: 'INVALID_OAUTH_STATE' });
}

// Helper to sanitize safe user object for response
async function formatUserResponse(user: User) {
  const memberships = (await identity.getMembershipsByUserId(user.id));
  return {
    id: user.id,
    globalRole: globalRoleOf(user),
    organizationId: user.organizationId,
    email: user.email,
    phone: user.phone,
    fullName: user.fullName,
    role: user.role,
    avatarUrl: user.avatarUrl,
    emailVerified: user.emailVerified ?? false,
    phoneVerified: user.phoneVerified ?? false,
    authProviders: user.authProviders || ['email'],
    googleId: user.googleId,
    classroomId: user.classroomId,
    studentIdNumber: user.studentIdNumber,
    teacherSpecialization: user.teacherSpecialization,
    memberships,
    createdAt: user.createdAt,
  };
}

// Account mutations return identity fields projected onto the context already
// authorized by middleware, never onto legacy users.role or request payload roles.
async function formatAccountUserResponse(user: User, req: PlatformRequest) {
  const sameIdentity = req.user?.id === user.id;
  const membership = req.membership;
  if (sameIdentity && req.activeContext?.type === 'ORGANIZATION' && req.organization &&
      membership?.status === 'ACTIVE' && membership.userId === user.id &&
      membership.organizationId === req.organization.id) {
    return formatUserResponse({ ...user, globalRole: globalRoleOf(user),
      organizationId: req.organization.id, role: membership.role,
      classroomId: membership.classroomId, studentIdNumber: membership.studentIdNumber,
      teacherSpecialization: membership.teacherSpecialization });
  }
  if (sameIdentity && req.activeContext?.type === 'ORGANIZATION' && req.organization &&
      globalRoleOf(user) === 'SUPER_ADMIN' && req.activeContext.role === 'SUPER_ADMIN') {
    return formatUserResponse({ ...personalUser(user), organizationId: req.organization.id });
  }
  return formatUserResponse(personalUser(user));
}

/**
 * Unified Super Admin Email Verifier
 * Reads exclusively from SUPER_ADMIN_EMAILS environment variable (comma-separated).
 * Performs case-insensitive matching and trimming. Never assumes any fallback or hardcoded email.
 */
export function isSuperAdminEmail(email?: string): boolean {
  if (!email || typeof email !== 'string') return false;
  const configuredAdmins = (process.env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (configuredAdmins.length === 0) return false;
  return configuredAdmins.includes(email.trim().toLowerCase());
}

// A provider-verified, verified-email identity is resolved under one transaction.
// Global unique normalized email/Google IDs reject concurrent duplicate creation.
export async function resolveGoogleIdentity(profile: GoogleProfile): Promise<User> {
  if (!profile.email_verified || !profile.sub || !profile.email) throw new Error('GOOGLE_EMAIL_NOT_VERIFIED');
  const resolve = () => identity.transaction(async () => {
    const email = profile.email.trim().toLowerCase();
    // All invitation consumers lock invitation -> user in this order.
    const invitation = await identity.getPendingInvitationByEmailForUpdate(email);
    const byGoogle = await identity.findUserByGoogleId(profile.sub);
    const byEmail = await identity.findUserByEmail(email);
    if (byGoogle && byEmail && byGoogle.id !== byEmail.id) throw new Error('GOOGLE_IDENTITY_CONFLICT');
    let user = byGoogle || byEmail;
    if (user) {
      if (!user.isActive) throw new Error('ACCOUNT_INACTIVE');
      const unverifiedPassword = !user.emailVerified && Boolean(user.passwordHash);
      user = (await identity.linkAccountProvider(user.id, 'google', { googleId: profile.sub }))!;
      user = (await identity.updateUser(user.id, undefined, {
        email: email, emailVerified: true,
        // A verified provider must not inherit a password planted by an unverified
        // email registrant. Updating verification/password also revokes old tokens.
        ...(unverifiedPassword ? {
          passwordHash: undefined,
          phone: undefined,
          phoneVerified: false,
          authProviders: ['google'] as AuthProviderType[],
        } : {}),
        ...(profile.picture && !user.avatarUrl ? {avatarUrl:profile.picture} : {}),
        ...(isSuperAdminEmail(email) ? {role:'SUPER_ADMIN' as UserRole} : {}),
      }))!;
    } else {
      user = await identity.createUser({
        email, fullName: profile.name || email.split('@')[0],
        avatarUrl: profile.picture, googleId: profile.sub, emailVerified:true, phoneVerified:false,
        authProviders:['google'], isActive:true,
        role: isSuperAdminEmail(email) ? 'SUPER_ADMIN' : 'PENDING',
      });
    }
    if (invitation) {
      await identity.addMembership({
        userId: user.id,
        organizationId: invitation.organizationId,
        role: invitation.role,
        isDefault: !(await identity.getMembershipsByUserId(user.id)).some((membership) => membership.status === 'ACTIVE'),
        status: 'ACTIVE',
        classroomId: invitation.classroomId,
        teacherSpecialization: invitation.teacherSpecialization,
        studentIdNumber: invitation.studentIdNumber,
      });
      if (!(await identity.markInvitationUsed(invitation.id, invitation.organizationId))) throw new Error('INVITATION_ALREADY_USED');
      user = (await identity.getUserById(user.id))!;
    }
    return user;
  });
  try { return await resolve(); }
  catch (error) {
    if ((error as {code?:string}).code !== '23505') throw error;
    return resolve();
  }
}

// Helper to generate the token and figure out the initial context for login
async function generateLoginContext(user: User, preferredOrgId?: string, contextType?: 'PERSONAL' | 'ORGANIZATION') {
  const memberships = await identity.getMembershipsByUserId(user.id);
  const selected = contextType === 'PERSONAL' ? undefined :
    memberships.find(m => m.organizationId === preferredOrgId && m.status === 'ACTIVE')
    || memberships.find(m => m.isDefault && m.status === 'ACTIVE')
    || memberships.find(m => m.status === 'ACTIVE');
  const org = selected ? await identity.getOrganizationById(selected.organizationId) : undefined;
  if (selected && org?.isActive && globalRoleOf(user) !== 'SUPER_ADMIN') {
    const contextUser: User = { ...user, globalRole: globalRoleOf(user), organizationId: org.id, role: selected.role,
      classroomId: selected.classroomId, studentIdNumber: selected.studentIdNumber, teacherSpecialization: selected.teacherSpecialization };
    return {
      token: generateToken(user, org.id, selected.role, selected.id, 'ORGANIZATION'), org,
      activeMembership: selected, requiresOnboarding: false, contextUser,
      activeContext: { type: 'ORGANIZATION' as const, organizationId: org.id, organization: org,
        membershipId: selected.id, role: selected.role, classroomId: selected.classroomId,
        studentProfileId: selected.studentProfileId, isPersonal: false },
    };
  }
  const contextUser = personalUser(user);
  return { token: generateToken(contextUser, undefined, contextUser.role, undefined, 'PERSONAL'),
    org: undefined, activeMembership: undefined, requiresOnboarding: false, contextUser,
    activeContext: personalContext(user) };
}

// ====================================================================
// 1. STANDARD CREDENTIALS AUTH (EMAIL / PHONE & PASSWORD)
// ====================================================================

// POST /api/v1/auth/login (Support Login via Email OR Phone)
authRouter.post('/login', loginLimiter, async (req: PlatformRequest, res: express.Response) => {
  try {
    const { email, identifier, phone, password, tenantSlug, contextType } = req.body;
    const loginIdentifier = sanitizeString(identifier || email || phone);

    if (!loginIdentifier) {
      return res.status(400).json({
        success: false,
        error: 'EMAIL_REQUIRED',
        message: 'البريد الإلكتروني أو رقم الهاتف مطلوب لتسجيل الدخول',
      });
    }

    let orgId: string | undefined = undefined;
    if (tenantSlug) {
      const org = (await identity.getOrganizationBySlug(sanitizeString(tenantSlug)));
      if (org) orgId = org.id;
    }

    const lookupOrgId = process.env.NODE_ENV === 'production' ? undefined : orgId;
    let user: User | undefined = undefined;

    // Check if identifier is email or phone
    if (isValidEmail(loginIdentifier)) {
      user = (await identity.findUserByEmail(loginIdentifier.toLowerCase(), lookupOrgId));
    } else {
      const phoneNorm = normalizePhoneNumber(loginIdentifier);
      if (phoneNorm.isValid) {
        user = (await identity.findUserByPhone(phoneNorm.e164, lookupOrgId));
      } else {
        // Fallback search by email
        user = (await identity.findUserByEmail(loginIdentifier.toLowerCase(), lookupOrgId));
      }
    }

    if (!user || !user.isActive) {
      return res.status(401).json({
        success: false,
        error: 'INVALID_CREDENTIALS',
        message: 'بيانات تسجيل الدخول غير صحيحة أو الحساب غير مفعّل',
      });
    }

    // Password authentication always requires both factors. OAuth/OTP use separate endpoints.
    if (typeof password !== 'string' || !password || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ success: false, error: 'INVALID_CREDENTIALS', message: 'كلمة المرور غير صحيحة' });
    }

    // Auto-promote user to SUPER_ADMIN if email is configured in SUPER_ADMIN_EMAILS
    if (user.emailVerified && isSuperAdminEmail(user.email) && user.role !== 'SUPER_ADMIN') {
      const updatedUser = (await identity.updateUser(user.id, undefined, { role: 'SUPER_ADMIN' }));
      if (updatedUser) {
        user = updatedUser;
      }
    }

    const { token, org, requiresOnboarding, contextUser, activeContext } = (await generateLoginContext(user, orgId, contextType));

    db.logAction(org?.id || 'platform', user.id, user.email, 'LOGIN', 'User', user.id, {}, req.ip);

    return res.json({
      success: true,
      token,
      user: (await formatUserResponse(contextUser)),
      organization: org || null,
      activeContext,
      requiresOnboarding,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/auth/register (Standard User Registration)
authRouter.post('/register', registerLimiter, async (req: PlatformRequest, res: express.Response) => {
  try {
    const { fullName, email, phone, password } = req.body;

    if (!fullName || !email) {
      return res.status(400).json({
        success: false,
        error: 'MISSING_FIELDS',
        message: 'الاسم الكامل والبريد الإلكتروني أو رقم الهاتف مطلوبان للتسجيل',
      });
    }

    const cleanFullName = sanitizeString(fullName);
    if (cleanFullName.length < 2) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_NAME',
        message: 'يرجى إدخال اسم صحيح مكون من حرفين على الأقل',
      });
    }

    let cleanEmail = '';
    if (email) {
      cleanEmail = sanitizeString(email).toLowerCase();
      if (!isValidEmail(cleanEmail)) {
        return res.status(400).json({
          success: false,
          error: 'INVALID_EMAIL',
          message: 'صيغة البريد الإلكتروني غير صحيحة',
        });
      }
    }

    let cleanPhone = '';
    if (phone) {
      const phoneNorm = normalizePhoneNumber(phone);
      if (!phoneNorm.isValid) {
        return res.status(400).json({
          success: false,
          error: 'INVALID_PHONE',
          message: phoneNorm.error || 'صيغة رقم الهاتف غير صالحة',
        });
      }
      cleanPhone = phoneNorm.e164;
    }

    // Public signup is always a global identity, including development/test.
    const orgId = undefined;

    // Check duplicate email
    if (cleanEmail) {
      const existingEmail = (await identity.findUserByEmail(cleanEmail));
      if (existingEmail) {
        return res.status(400).json({
          success: false,
          error: 'EMAIL_IN_USE',
          message: 'البريد الإلكتروني مستخدم بالفعل، يرجى تسجيل الدخول أو استعادة كلمة المرور',
        });
      }
    }

    // Check duplicate phone
    if (cleanPhone) {
      const existingPhone = (await identity.findUserByPhone(cleanPhone));
      if (existingPhone) {
        return res.status(400).json({
          success: false,
          error: 'PHONE_IN_USE',
          message: 'رقم الهاتف مستخدم بالفعل بحساب آخر',
        });
      }
    }

    const policy = validatePasswordStrength(password);
    if (!policy.isValid) return res.status(400).json({ success: false, error: 'WEAK_PASSWORD', message: policy.message });
    const passwordHash = hashPassword(password);
    const providers: AuthProviderType[] = ['email'];
    const chosenRole: UserRole = 'PENDING'; // Persisted legacy compatibility only.

    const newUser = (await identity.createUser({
      organizationId: orgId,
      email: cleanEmail || `user_${Date.now()}@rtiqa.local`,
      phone: cleanPhone || undefined,
      fullName: cleanFullName,
      passwordHash,
      role: chosenRole,
      emailVerified: false,
      phoneVerified: false,
      authProviders: providers.length > 0 ? providers : ['email'],
      isActive: true,
    }));

    const { token, org: generatedOrg, requiresOnboarding, contextUser, activeContext } = (await generateLoginContext(newUser, undefined, 'PERSONAL'));

    // Create verification token if email provided
    let verificationSent = false;
    if (cleanEmail) {
      const rawToken = generateSecureToken(24);
      const tokenHash = hashOtp(rawToken);
      (await identity.createEmailVerificationToken(newUser.id, cleanEmail, tokenHash, 1440, tokenLookupHash(rawToken)));
      // Account creation succeeds even when delivery is unavailable. Never
      // report "verificationSent" unless the provider actually accepted it.
      try {
        const delivery = await emailService.sendEmailVerificationEmail({
          to: newUser.email,
          verificationToken: rawToken,
        });
        verificationSent = delivery.success;
      } catch {
        verificationSent = false;
      }
    }

    db.logAction(orgId ?? 'platform', newUser.id, newUser.email, 'REGISTER', 'User', newUser.id, { role: chosenRole }, req.ip);

    return res.status(201).json({
      success: true,
      token,
      user: (await formatUserResponse(contextUser)),
      organization: generatedOrg || null,
      activeContext,
      requiresOnboarding,
      verificationSent,
      message: 'تم إنشاء الحساب بنجاح',
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// ====================================================================
// 2. PHONE NUMBER & OTP AUTHENTICATION FLOW
// ====================================================================

// Keep every auth entry point on the same delivery/error-handling contract.
authRouter.use(otpDeliveryRouter);

// POST /api/v1/auth/phone/otp/verify (Verify OTP & Login or Register)
authRouter.post('/phone/otp/verify', loginLimiter, async (req: express.Request, res: express.Response) => {
  try {
    const { phone, code, fullName, tenantSlug } = req.body;

    const phoneNorm = normalizePhoneNumber(phone);
    if (!phoneNorm.isValid) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_PHONE',
        message: phoneNorm.error || 'رقم الهاتف غير صالح',
      });
    }

    if (!code || typeof code !== 'string' || code.trim().length < 4) {
      return res.status(400).json({
        success: false,
        error: 'CODE_REQUIRED',
        message: 'رمز التحقق مطلوب',
      });
    }

    const activeOtp = (await identity.getLatestActivePhoneOtp(phoneNorm.e164));
    if (!activeOtp) {
      return res.status(400).json({
        success: false,
        error: 'OTP_EXPIRED_OR_NOT_FOUND',
        message: 'رمز التحقق منتهي الصلاحية أو غير موجود، يرجى طلب رمز جديد',
      });
    }

    const isMatch = verifyOtp(code.trim(), activeOtp.otpHash);
    if (!isMatch) {
      const attempts = (await identity.incrementPhoneOtpAttempts(activeOtp.id));
      const remainingAttempts = Math.max(0, activeOtp.maxAttempts - attempts);

      if (remainingAttempts === 0) {
        return res.status(400).json({
          success: false,
          error: 'OTP_MAX_ATTEMPTS_EXCEEDED',
          message: 'تم تجاوز عدد المحاولات الخاطئة. تم إلغاء الرمز، يرجى طلب رمز جديد.',
        });
      }

      return res.status(400).json({
        success: false,
        error: 'INVALID_OTP',
        message: `رمز التحقق غير صحيح. يتبقى لديك ${remainingAttempts} محاولات.`,
        remainingAttempts,
      });
    }

    // OTP Verified! Mark used
    (await identity.markPhoneOtpUsed(activeOtp.id));

    // Find or create user
    let user = (await identity.findUserByPhone(phoneNorm.e164));

    if (!user) {
      const userName = fullName ? sanitizeString(fullName) : `مستخدم ${phoneNorm.e164.slice(-4)}`;

      user = (await identity.createUser({
        organizationId: undefined,
        email: `phone_${phoneNorm.e164.replace(/[^0-9]/g, '')}@rtiqa.local`,
        phone: phoneNorm.e164,
        fullName: userName,
        role: 'PENDING',
        phoneVerified: true,
        authProviders: ['phone'],
        isActive: true,
      }));
    } else {
      // Update phoneVerified flag and link provider if not present
      (await identity.linkAccountProvider(user.id, 'phone', { phone: phoneNorm.e164 }));
      user = (await identity.getUserById(user.id))!;
    }

    const { token, org, requiresOnboarding, contextUser, activeContext } = (await generateLoginContext(user, undefined, req.body.contextType));

    db.logAction(org?.id || 'platform', user.id, user.email, 'LOGIN_PHONE_OTP', 'User', user.id, { phone: phoneNorm.e164 }, req.ip);

    return res.json({
      success: true,
      token,
      user: (await formatUserResponse(contextUser)),
      organization: org || null,
      activeContext,
      requiresOnboarding,
      message: 'تم التحقق وتسجيل الدخول بنجاح',
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// ====================================================================
// 3. GOOGLE SIGN-IN & OAUTH FLOW
// ====================================================================

// GET /api/v1/auth/google/url (Get Google OAuth Authorization URL)
authRouter.get('/google/url', async (req: express.Request, res: express.Response) => {
  try {
    const tenantSlug = req.query.tenantSlug as string | undefined;
    const { state, flowId } = generateOAuthState();
    const origin = applicationOrigin(req);
    const redirectUri = `${origin}/api/v1/auth/google/callback`;

    await identity.createOAuthState({
      flowId,
      stateHash: tokenLookupHash(state),
      tenantSlug: tenantSlug ? sanitizeString(tenantSlug) : undefined,
      trustedOrigin: origin,
      expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS).toISOString(),
    });
    res.setHeader('Set-Cookie', oauthCookie(state, flowId, origin));
    res.setHeader('Cache-Control', 'no-store');

    const { url, clientId } = buildGoogleAuthUrl(redirectUri, state);
    const { isConfigured } = getGoogleOAuthCredentials();

    return res.json({
      success: true,
      url,
      clientId,
      state,
      flowId,
      trustedOrigin: origin,
      isConfigured,
      redirectUri,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET & POST /api/v1/auth/google/callback (Handle Google OAuth Callback)
const handleGoogleCallback = async (req: express.Request, res: express.Response) => {
  try {
    const code = (req.query.code || req.body?.code) as string;
    const state = (req.query.state || req.body?.state) as string;
    const isPopup = req.query.popup === 'true' || Boolean(req.headers.accept?.includes('text/html'));
    const flowId = parseOAuthStateFlowId(state);
    if (!flowId || !oauthStateMatchesCookie(state, getCookie(req, oauthCookieName(flowId)))) {
      return invalidOAuthStateResponse(req, res, flowId, isPopup);
    }
    const stateRecord = await identity.consumeOAuthState(tokenLookupHash(state));
    if (!stateRecord || stateRecord.flowId !== flowId) {
      return invalidOAuthStateResponse(req, res, flowId, isPopup);
    }
    const origin = stateRecord.trustedOrigin;
    res.setHeader('Set-Cookie', oauthCookie('', flowId, origin, true));
    if (!code) {
      if (isPopup) return oauthPopupResponse(res.status(400), origin, { type: 'GOOGLE_AUTH_ERROR', error: 'MISSING_CODE', flowId });
      return res.status(400).json({ success: false, error: 'CODE_REQUIRED', message: 'رمز تفويض Google مطلوب' });
    }
    const redirectUri = `${origin}/api/v1/auth/google/callback`;

    const exchange = await exchangeGoogleCodeForProfile(code, redirectUri);
    if (!exchange.success || !exchange.profile) {
      if (isPopup) {
        return oauthPopupResponse(res.status(400), origin, { type: 'GOOGLE_AUTH_ERROR', error: exchange.error, flowId });
      }
      return res.status(400).json({ success: false, error: 'GOOGLE_AUTH_FAILED', message: exchange.error });
    }

    const { profile } = exchange;
    const user = await resolveGoogleIdentity(profile);

    const { token, org, requiresOnboarding: isNewUserPendingOnboarding, contextUser, activeContext } = (await generateLoginContext(user));

    const logOrgId = org?.id || 'platform';
    db.logAction(logOrgId, user.id, user.email, 'LOGIN_GOOGLE', 'User', user.id, {
      googleSub: profile.sub,
      isPendingOnboarding: isNewUserPendingOnboarding,
    }, req.ip);

    if (isPopup) {
      return oauthPopupResponse(res, origin, { type: 'GOOGLE_AUTH_SUCCESS', token, flowId });
    }

    return res.json({
      success: true,
      token,
      user: (await formatUserResponse(contextUser)),
      organization: org || null,
      activeContext,
      status: isNewUserPendingOnboarding ? 'PENDING_ONBOARDING' : 'AUTHENTICATED',
      requiresOnboarding: isNewUserPendingOnboarding,
      message: isNewUserPendingOnboarding
        ? 'تم التحقق من حساب Google بنجاح. يرجى اختيار الانضمام لمدرسة أو تسجيل مدرسة جديدة.'
        : 'تم تسجيل الدخول بواسطة Google بنجاح',
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
};

authRouter.get('/google/callback', handleGoogleCallback);
authRouter.post('/google/callback', handleGoogleCallback);

// POST /api/v1/auth/google/verify-credential (Google One Tap / Google Button Credential)
authRouter.post('/google/verify-credential', loginLimiter, async (req: express.Request, res: express.Response) => {
  try {
    const { credential } = req.body;
    if (!credential) {
      return res.status(400).json({ success: false, error: 'CREDENTIAL_REQUIRED', message: 'رمز Google Credential مطلوب' });
    }

    const verify = await verifyGoogleIdToken(credential);
    if (!verify.success || !verify.profile) {
      return res.status(401).json({
        success: false,
        error: 'INVALID_GOOGLE_CREDENTIAL',
        message: verify.error || 'فشل التحقق من هوية Google',
      });
    }

    const { profile } = verify;
    const user = await resolveGoogleIdentity(profile);

    const { token, org, requiresOnboarding: isNewUserPendingOnboarding, contextUser, activeContext } = (await generateLoginContext(user, undefined, req.body.contextType));

    const logOrgId = org?.id || 'platform';
    db.logAction(logOrgId, user.id, user.email, 'LOGIN_GOOGLE_CREDENTIAL', 'User', user.id, {
      isPendingOnboarding: isNewUserPendingOnboarding,
    }, req.ip);

    return res.json({
      success: true,
      token,
      user: (await formatUserResponse(contextUser)),
      organization: org || null,
      activeContext,
      status: isNewUserPendingOnboarding ? 'PENDING_ONBOARDING' : 'AUTHENTICATED',
      requiresOnboarding: isNewUserPendingOnboarding,
      message: isNewUserPendingOnboarding
        ? 'تم التحقق من حساب Google بنجاح. يرجى اختيار الانضمام لمدرسة أو تسجيل مدرسة جديدة.'
        : 'تم تسجيل الدخول بواسطة حساب Google بنجاح',
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// ====================================================================
// 4. PASSWORD RESET & EMAIL VERIFICATION FLOWS
// ====================================================================

// POST /api/v1/auth/forgot-password (Safe user enumeration protected)
authRouter.post('/forgot-password', forgotPasswordLimiter, async (req: express.Request, res: express.Response) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, error: 'EMAIL_REQUIRED', message: 'البريد الإلكتروني مطلوب' });
    }

    const cleanEmail = sanitizeString(email).toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'INVALID_EMAIL', message: 'صيغة البريد الإلكتروني غير صالحة' });
    }

    const user = (await identity.findUserByEmail(cleanEmail));
    let resetTokenValue: string | undefined = undefined;

    if (user && user.isActive) {
      const rawToken = generateSecureToken(32);
      const tokenHash = hashOtp(rawToken);
      (await identity.createPasswordResetToken(user.id, user.email, tokenHash, 60, tokenLookupHash(rawToken)));
      resetTokenValue = rawToken;

      const org = user.organizationId ? (await identity.getOrganizationById(user.organizationId)) : undefined;
      // Keep delivery inside the request lifetime: serverless runtimes may
      // suspend outstanding work as soon as the HTTP response finishes.
      try {
        const delivery = await emailService.sendPasswordResetEmail({
          to: user.email,
          recipientName: user.fullName,
          resetToken: rawToken,
          tenantSlug: org?.slug,
          orgName: org?.name,
        });
        if (!delivery.success) console.error('[Auth] Password reset email delivery failed');
      } catch {
        // Keep provider errors, credentials, recipient details and tokens out
        // of both logs and the enumeration-safe public response.
        console.error('[Auth] Password reset email delivery failed');
      }

      db.logAction(user.organizationId ?? 'platform', user.id, user.email, 'REQUEST_PASSWORD_RESET', 'User', user.id, {}, req.ip);
    }

    // Always return safe friendly success message regardless of existence (Anti-Enumeration)
    return res.json({
      success: true,
      message: 'إذا كان البريد الإلكتروني مسجلاً لدينا، فستتلقى تعليمات استعادة كلمة المرور قريباً.',
      ...(process.env.NODE_ENV !== 'production' && resetTokenValue ? { devResetToken: resetTokenValue } : {}),
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/auth/reset-password (Set new password with token)
authRouter.post('/reset-password', async (req: express.Request, res: express.Response) => {
  try {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) {
      return res.status(400).json({
        success: false,
        error: 'MISSING_FIELDS',
        message: 'رمز الاستعادة وكلمة المرور الجديدة مطلوبان',
      });
    }

    const pStrength = validatePasswordStrength(newPassword);
    if (!pStrength.isValid) {
      return res.status(400).json({
        success: false,
        error: 'WEAK_PASSWORD',
        message: pStrength.message,
      });
    }

    const user = await identity.consumePasswordReset(token, hashPassword(newPassword));
    if (!user) {
      return res.status(400).json({ success: false, error: 'INVALID_OR_EXPIRED_TOKEN', message: 'رابط استعادة كلمة المرور غير صالح أو منتهي الصلاحية' });
    }

    db.logAction(user.organizationId ?? 'platform', user.id, user.email, 'RESET_PASSWORD', 'User', user.id, {}, req.ip);

    return res.json({
      success: true,
      message: 'تم تحديث كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول بكلمة المرور الجديدة.',
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/auth/change-password (Authenticated User)
authRouter.post('/change-password', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = req.user!;

    if (!newPassword) {
      return res.status(400).json({ success: false, error: 'NEW_PASSWORD_REQUIRED', message: 'كلمة المرور الجديدة مطلوبة' });
    }

    // If user has existing password, verify currentPassword
    if (user.passwordHash) {
      if (!currentPassword) {
        return res.status(400).json({ success: false, error: 'CURRENT_PASSWORD_REQUIRED', message: 'كلمة المرور الحالية مطلوبة' });
      }
      if (!verifyPassword(currentPassword, user.passwordHash)) {
        return res.status(400).json({ success: false, error: 'INCORRECT_PASSWORD', message: 'كلمة المرور الحالية غير صحيحة' });
      }
    }

    const pStrength = validatePasswordStrength(newPassword);
    if (!pStrength.isValid) {
      return res.status(400).json({ success: false, error: 'WEAK_PASSWORD', message: pStrength.message });
    }

    const newHash = hashPassword(newPassword);
    const updated = await identity.updateUser(user.id, undefined, { passwordHash: newHash });
    if (!updated) return res.status(404).json({ success: false, error: 'USER_NOT_FOUND' });

    // Both repositories rotate authVersion when the password changes. Return a
    // fresh token for this verified session so it does not remain deceptively
    // logged in with an already-invalid credential. Other device tokens expire.
    const token = req.activeContext?.type === 'ORGANIZATION' && req.organization
      ? generateToken(updated, req.organization.id, req.membership?.role || user.role,
          req.membership?.id, 'ORGANIZATION')
      : generateToken(personalUser(updated), undefined, personalUser(updated).role,
          undefined, 'PERSONAL');

    db.logAction(user.organizationId ?? 'platform', user.id, user.email, 'CHANGE_PASSWORD', 'User', user.id, {}, req.ip);

    return res.json({
      success: true,
      message: 'تم تغيير كلمة المرور بنجاح',
      token,
      user: await formatAccountUserResponse(updated, req),
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/auth/verify-email/send (Send verification email)
authRouter.post('/verify-email/send', emailVerificationSendLimiter, requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = req.user!;
    const force = req.body && req.body.force === true;
    if (user.emailVerified && !force && process.env.NODE_ENV === 'production') {
      return res.json({ success: true, message: 'البريد الإلكتروني موثق بالفعل', alreadyVerified: true });
    }

    const rawToken = generateSecureToken(24);
    const tokenHash = hashOtp(rawToken);
    (await identity.createEmailVerificationToken(user.id, user.email, tokenHash, 1440, tokenLookupHash(rawToken)));

    // Serverless functions can suspend unfinished work after responding.
    // Await the provider and never claim delivery on rejection or timeout.
    let delivered = false;
    try {
      const delivery = await emailService.sendEmailVerificationEmail({
        to: user.email,
        verificationToken: rawToken,
      });
      delivered = delivery.success;
    } catch {
      delivered = false;
    }
    if (!delivered) {
      return res.status(503).json({
        success: false,
        error: 'EMAIL_DELIVERY_UNAVAILABLE',
        message: 'تعذر إرسال رسالة التأكيد. حاول مرة أخرى لاحقاً.',
      });
    }

    db.logAction(user.organizationId ?? 'platform', user.id, user.email, 'SEND_EMAIL_VERIFICATION', 'User', user.id, {}, req.ip);

    return res.json({
      success: true,
      message: 'تم إرسال رابط تأكيد البريد الإلكتروني بنجاح',
      ...(process.env.NODE_ENV !== 'production' ? { devVerificationToken: rawToken } : {}),
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/auth/verify-email/confirm (Confirm email token)
authRouter.post('/verify-email/confirm', emailVerificationConfirmLimiter, async (req: PlatformRequest, res: express.Response) => {
  try {
    const token = req.body?.token;
    if (typeof token !== 'string' || !token.trim()) {
      return res.status(400).json({ success: false, error: 'TOKEN_REQUIRED', message: 'رمز التأكيد مطلوب' });
    }

    const updated = await identity.consumeEmailVerification(token);
    if (!updated) {
      return res.status(400).json({ success: false, error: 'INVALID_OR_EXPIRED_TOKEN', message: 'رمز التحقق غير صالح أو منتهي الصلاحية' });
    }

    // This public one-time token verifies ownership only. It is not a
    // credential for reading the user's profile or organization memberships.
    // authVersion changes on confirmation, so clients must sign in again.
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      message: 'تم توثيق البريد الإلكتروني بنجاح',
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// ====================================================================
// 5. ACCOUNT LINKING & UNLINKING
// ====================================================================

// POST /api/v1/auth/link/google (Link Google account to active user)
authRouter.post('/link/google', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const { credential, code } = req.body;
    const user = req.user!;

    let googleSub = '';
    let googleEmail = '';

    if (credential) {
      const verify = await verifyGoogleIdToken(credential);
      if (!verify.success || !verify.profile) {
        return res.status(400).json({ success: false, error: 'INVALID_GOOGLE_TOKEN', message: verify.error });
      }
      googleSub = verify.profile.sub;
      googleEmail = verify.profile.email;
    } else if (code) {
      const redirectUri = `${applicationOrigin(req)}/api/v1/auth/google/callback`;
      const exchange = await exchangeGoogleCodeForProfile(code, redirectUri);
      if (!exchange.success || !exchange.profile) {
        return res.status(400).json({ success: false, error: 'GOOGLE_EXCHANGE_FAILED', message: exchange.error });
      }
      googleSub = exchange.profile.sub;
      googleEmail = exchange.profile.email;
    } else {
      return res.status(400).json({ success: false, error: 'CREDENTIAL_OR_CODE_REQUIRED' });
    }

    const existingEmail = await identity.findUserByEmail(googleEmail);
    if (existingEmail && existingEmail.id !== user.id) {
      return res.status(409).json({success:false,error:'GOOGLE_IDENTITY_CONFLICT'});
    }

    // Check if another user already has this googleId
    const existingGoogle = (await identity.findUserByGoogleId(googleSub));
    if (existingGoogle && existingGoogle.id !== user.id) {
      return res.status(400).json({
        success: false,
        error: 'GOOGLE_ACCOUNT_ALREADY_LINKED',
        message: 'حساب Google هذا مرتبط بحساب آخر بالفعل.',
      });
    }

    const updated = (await identity.linkAccountProvider(user.id, 'google', {
      googleId: googleSub,
      email: googleEmail,
    }));

    db.logAction(user.organizationId ?? 'platform', user.id, user.email, 'LINK_PROVIDER', 'User', user.id, { provider: 'google' }, req.ip);

    return res.json({
      success: true,
      message: 'تم ربط حساب Google بنجاح',
      user: updated ? (await formatAccountUserResponse(updated, req)) : undefined,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/auth/link/phone (Link verified phone to active user)
authRouter.post('/link/phone', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const { phone, code } = req.body;
    const user = req.user!;

    const phoneNorm = normalizePhoneNumber(phone);
    if (!phoneNorm.isValid) {
      return res.status(400).json({ success: false, error: 'INVALID_PHONE', message: phoneNorm.error });
    }

    const activeOtp = (await identity.getLatestActivePhoneOtp(phoneNorm.e164));
    if (!activeOtp) {
      return res.status(400).json({ success: false, error: 'OTP_NOT_FOUND', message: 'رمز التحقق غير صالح أو منتهي الصلاحية' });
    }

    if (!verifyOtp(code, activeOtp.otpHash)) {
      return res.status(400).json({ success: false, error: 'INVALID_OTP', message: 'رمز التحقق غير صحيح' });
    }

    (await identity.markPhoneOtpUsed(activeOtp.id));

    // Check if phone belongs to another user
    const existingUser = (await identity.findUserByPhone(phoneNorm.e164));
    if (existingUser && existingUser.id !== user.id) {
      return res.status(400).json({
        success: false,
        error: 'PHONE_ALREADY_LINKED',
        message: 'رقم الهاتف هذا مرتبط بحساب مستخدم آخر',
      });
    }

    const updated = (await identity.linkAccountProvider(user.id, 'phone', { phone: phoneNorm.e164 }));

    db.logAction(user.organizationId ?? 'platform', user.id, user.email, 'LINK_PROVIDER', 'User', user.id, { provider: 'phone' }, req.ip);

    return res.json({
      success: true,
      message: 'تم ربط رقم الهاتف بنجاح',
      user: updated ? (await formatAccountUserResponse(updated, req)) : undefined,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// DELETE /api/v1/auth/unlink/:provider (Unlink an authentication provider)
authRouter.delete('/unlink/:provider', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const provider = req.params.provider as AuthProviderType;
    const user = req.user!;

    if (!['email', 'phone', 'google'].includes(provider)) {
      return res.status(400).json({ success: false, error: 'INVALID_PROVIDER', message: 'مزود الهوية غير صالح' });
    }

    const result = (await identity.unlinkAccountProvider(user.id, provider));
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: result.error,
        message:
          result.error === 'CANNOT_UNLINK_LAST_PROVIDER'
            ? 'لا يمكن إلغاء ربط وسيلة تسجيل الدخول الوحيدة المتبقية في حسابك'
            : 'فشل إلغاء ربط المزود',
      });
    }

    db.logAction(user.organizationId ?? 'platform', user.id, user.email, 'UNLINK_PROVIDER', 'User', user.id, { provider }, req.ip);

    return res.json({
      success: true,
      message: `تم إلغاء ربط ${provider} بنجاح`,
      user: result.user ? (await formatAccountUserResponse(result.user, req)) : undefined,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// ====================================================================
// 6. PROFILE & MULTI-TENANT SWITCHER
// ====================================================================

// GET /api/v1/auth/profile (Full User Identity Profile & Memberships)
authRouter.get('/profile', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = req.user!;
    const organization = req.organization;
    return res.json({
      success: true,
      user: (await formatUserResponse(user)),
      organization,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// PUT /api/v1/auth/profile (Update User Profile Details)
authRouter.put('/profile', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = req.user!;
    const { fullName, avatarUrl, phone } = req.body;

    if (phone !== undefined) {
      return res.status(400).json({
        success: false,
        error: 'PHONE_VERIFICATION_REQUIRED',
        message: 'Phone changes must use the verified phone-linking flow.',
      });
    }

    const updates: Partial<User> = {};
    if (fullName) updates.fullName = sanitizeString(fullName);
    if (avatarUrl !== undefined) updates.avatarUrl = sanitizeString(avatarUrl);

    const updated = (await identity.updateUser(user.id, undefined, updates));

    db.logAction(user.organizationId ?? 'platform', user.id, user.email, 'UPDATE_PROFILE', 'User', user.id, updates, req.ip);

    return res.json({
      success: true,
      message: 'تم تحديث الملف الشخصي بنجاح',
      user: updated ? (await formatAccountUserResponse(updated, req)) : undefined,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/auth/switch-context & /api/v1/auth/switch-organization (Universal Context Switcher)
const handleSwitchContext = async (req: PlatformRequest, res: express.Response) => {
  try {
    const { membershipId, contextType, organizationId, organizationSlug } = req.body;
    const user = req.user!;
    const isPlatformAdmin = globalRoleOf(user) === 'SUPER_ADMIN';

    // Case 1: Switch to PERSONAL Space
    if (contextType === 'PERSONAL' || (!membershipId && !organizationId && !organizationSlug && contextType !== 'ORGANIZATION')) {
      const contextUser = personalUser(user);
      return res.json({ success: true,
        token: generateToken(contextUser, undefined, contextUser.role, undefined, 'PERSONAL'),
        activeContext: personalContext(user), organization: null, activeRole: globalRoleOf(user),
        user: await formatUserResponse(contextUser), message: 'تم التبديل بنجاح إلى المساحة الشخصية' });
    }

    // Case 2: Switch using verified membershipId (Strict Server-Side Membership Lookup)
    if (membershipId) {
      const membership = (await identity.getMembershipById(membershipId));
      if (!membership || membership.userId !== user.id) {
        return res.status(403).json({
          success: false,
          error: 'INVALID_MEMBERSHIP',
          message: 'العضوية المحددة غير صحيحة أو لا تخص هذا الحساب',
        });
      }

      if (membership.status !== 'ACTIVE') {
        return res.status(403).json({
          success: false,
          error: 'MEMBERSHIP_NOT_ACTIVE',
          message:
            membership.status === 'PENDING_APPROVAL'
              ? 'طلب الانضمام قيد المراجعة والاعتماد من إدارة المدرسة'
              : 'هذه العضوية غير مفعلة حالياً',
        });
      }

      const targetOrg = (await identity.getOrganizationById(membership.organizationId));
      if (!targetOrg || !targetOrg.isActive) {
        return res.status(404).json({
          success: false,
          error: 'ORGANIZATION_NOT_FOUND',
          message: 'المؤسسة التعليمية غير موجودة أو غير نشطة',
        });
      }

      const targetRole = membership.role;
      const token = generateToken(user, targetOrg.id, targetRole, membership.id, 'ORGANIZATION');

      db.logAction(targetOrg.id, user.id, user.email, 'SWITCH_CONTEXT', 'Membership', membership.id, {}, req.ip);

      return res.json({
        success: true,
        token,
        activeContext: {
          type: 'ORGANIZATION',
          membershipId: membership.id,
          organizationId: targetOrg.id,
          organization: targetOrg,
          role: targetRole,
          studentProfileId: membership.studentProfileId,
          classroomId: membership.classroomId,
          isPersonal: false,
        },
        organization: targetOrg,
        activeRole: targetRole,
        user: (await formatUserResponse({ ...user, organizationId: targetOrg.id, role: targetRole, classroomId: membership.classroomId, studentIdNumber: membership.studentIdNumber, teacherSpecialization: membership.teacherSpecialization })),
        message: `تم التبديل بنجاح إلى: ${targetOrg.name}`,
      });
    }

    // Case 3: Switch using organizationId or organizationSlug (Backward compatibility & Super Admin)
    let targetOrg = organizationId ? (await identity.getOrganizationById(organizationId)) : undefined;
    if (!targetOrg && organizationSlug) {
      targetOrg = (await identity.getOrganizationBySlug(organizationSlug));
    }

    if (!targetOrg || !targetOrg.isActive) {
      return res.status(404).json({ success: false, error: 'ORGANIZATION_NOT_FOUND', message: 'المؤسسة غير موجودة' });
    }

    const membership = (await identity.getMembership(user.id, targetOrg.id));
    if (!membership && !isPlatformAdmin) {
      return res.status(403).json({
        success: false,
        error: 'NO_MEMBERSHIP_IN_ORG',
        message: 'ليس لديك عضوية في هذه المؤسسة التعليمية',
      });
    }

    if (membership && membership.status !== 'ACTIVE' && !isPlatformAdmin) {
      return res.status(403).json({
        success: false,
        error: 'MEMBERSHIP_NOT_ACTIVE',
        message: 'عضويتك في هذه المؤسسة قيد المراجعة أو غير نشطة',
      });
    }

    const activeMembership = membership?.status === 'ACTIVE' ? membership : undefined;
    const targetRole = activeMembership?.role || 'SUPER_ADMIN';
    const membershipIdResolved = activeMembership?.id;
    const token = generateToken(user, targetOrg.id, targetRole, membershipIdResolved, 'ORGANIZATION');

    db.logAction(targetOrg.id, user.id, user.email, 'SWITCH_ORGANIZATION', 'Organization', targetOrg.id, {}, req.ip);

    return res.json({
      success: true,
      token,
      activeContext: {
        type: 'ORGANIZATION',
        membershipId: membershipIdResolved,
        organizationId: targetOrg.id,
        organization: targetOrg,
        role: targetRole,
        studentProfileId: activeMembership?.studentProfileId,
        classroomId: activeMembership?.classroomId,
        isPersonal: false,
      },
      organization: targetOrg,
      activeRole: targetRole,
      user: (await formatUserResponse({ ...user, organizationId: targetOrg.id, role: targetRole, classroomId: activeMembership?.classroomId, studentIdNumber: activeMembership?.studentIdNumber, teacherSpecialization: activeMembership?.teacherSpecialization })),
      message: `تم التبديل بنجاح إلى: ${targetOrg.name}`,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
};

authRouter.post('/switch-context', requireAuth, handleSwitchContext);
authRouter.post('/switch-organization', requireAuth, handleSwitchContext);

// GET /api/v1/auth/me (Legacy / Context verification)
authRouter.get('/me', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  const activeCtx = req.activeContext || {
    type: req.organization ? ('ORGANIZATION' as const) : ('PERSONAL' as const),
    role: req.user!.role,
    organizationId: req.organization?.id,
    organization: req.organization,
    isPersonal: !req.organization,
  };
  return res.json({
    success: true,
    user: (await formatUserResponse(req.user!)),
    organization: req.organization || null,
    activeContext: activeCtx,
    activeRole: activeCtx.role,
  });
});

// POST /api/v1/auth/logout
authRouter.post('/logout', requireAuth, (req: PlatformRequest, res: express.Response) => {
  if (req.user && req.organization) {
    db.logAction(req.organization.id, req.user.id, req.user.email, 'LOGOUT', 'User', req.user.id, {}, req.ip);
  }
  return res.json({ success: true, message: 'Logged out successfully' });
});

// ====================================================================
// 7. DEMO SWITCH (FORBIDDEN IN PRODUCTION)
// ====================================================================
authRouter.post('/demo-switch', async (req: PlatformRequest, res: express.Response) => {
  // Production security guard: Demo persona switching is forbidden in production environments
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({
      success: false,
      error: 'DEMO_DISABLED',
      message: 'Demo persona switching is disabled in production environment.',
    });
  }

  try {
    const { persona, tenantSlug } = req.body;
    const targetSlug = tenantSlug || 'horizon';
    const org = (await identity.getOrganizationBySlug(targetSlug));

    if (!org) {
      return res.status(404).json({ success: false, error: 'ORGANIZATION_NOT_FOUND', message: 'المؤسسة غير موجودة' });
    }

    let email = 'admin@horizon.edu.sa';
    if (targetSlug === 'horizon') {
      if (persona === 'teacher') email = 'teacher@horizon.edu.sa';
      else if (persona === 'teacher2') email = 'teacher2@horizon.edu.sa';
      else if (persona === 'student') email = 'student@horizon.edu.sa';
      else if (persona === 'student2') email = 'student2@horizon.edu.sa';
      else if (persona === 'parent') email = 'parent@horizon.edu.sa';
      else email = 'admin@horizon.edu.sa';
    } else {
      if (persona === 'teacher') email = 'teacher.sara@elite.edu.sa';
      else if (persona === 'student') email = 'student@elite.edu.sa';
      else email = 'admin@elite.edu.sa';
    }

    const user = (await identity.findUserByEmail(email, org.id));
    if (!user) {
      return res.status(404).json({ success: false, error: 'USER_NOT_FOUND' });
    }

    const { token, org: generatedOrg, requiresOnboarding, contextUser, activeContext } = (await generateLoginContext(user));

    return res.json({
      success: true,
      token,
      user: (await formatUserResponse(contextUser)),
      organization: generatedOrg || null,
      activeContext,
      requiresOnboarding,
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// ====================================================================
// 8. SCHOOL REGISTRATION WIZARD
// ====================================================================
authRouter.post('/register-school', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const { schoolName, slug, legalName, countryCode, timezone, locale } = req.body || {};
    // Legacy clients without a country retain the existing SA default. New
    // clients must send a country and an explicit timezone for other markets.
    const trimmedCountryCode = countryCode === undefined ? 'SA'
      : typeof countryCode === 'string' ? countryCode.trim() : '';
    const normalizedCountryCode = /^[A-Za-z]{2}$/.test(trimmedCountryCode)
      ? trimmedCountryCode.toUpperCase() : '';
    if (!isISOCountryCode(normalizedCountryCode)) {
      return res.status(400).json({ success: false, error: 'UNSUPPORTED_COUNTRY_CODE' });
    }
    const trimmedTimezone = timezone === undefined
      ? LEGACY_COUNTRY_TIMEZONES[normalizedCountryCode]
      : typeof timezone === 'string' ? timezone.trim() : '';
    if (!trimmedTimezone) {
      return res.status(400).json({ success: false,
        error: timezone === undefined ? 'TIMEZONE_REQUIRED' : 'INVALID_TIMEZONE' });
    }
    if (!isIanaTimeZone(trimmedTimezone)) {
      return res.status(400).json({ success: false, error: 'INVALID_TIMEZONE' });
    }
    if (locale !== undefined && locale !== 'ar' && locale !== 'en') {
      return res.status(400).json({ success: false, error: 'INVALID_LOCALE' });
    }
    const authenticatedUser = req.user!;
    if (typeof schoolName !== 'string' || !sanitizeString(schoolName) || typeof slug !== 'string' || !slug) {
      return res.status(400).json({ success: false, error: 'MISSING_FIELDS', message: 'اسم المؤسسة ومعرفها مطلوبان' });
    }

    const cleanSlug = sanitizeString(slug).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanSlug || cleanSlug.length < 2) {
      return res.status(400).json({ success: false, error: 'INVALID_SLUG', message: 'معرف المدرسة يجب أن يتكون من حرفين على الأقل' });
    }

    // Check slug uniqueness
    const existing = (await identity.getOrganizationBySlug(cleanSlug));
    if (existing) {
      return res.status(400).json({ success: false, error: 'SLUG_TAKEN', message: 'اسم المعرف للمدرسة مستخدم بالفعل' });
    }

    const { org, admin, membership } = await identity.transaction(async () => {
      const org = (await identity.createOrganization({
        name: sanitizeString(schoolName),
        slug: cleanSlug,
        legalName: legalName ? sanitizeString(legalName) : undefined,
        countryCode: normalizedCountryCode,
        timezone: trimmedTimezone,
        locale: locale || 'ar',
        isActive: true,
      }));

      const admin = await identity.getUserById(authenticatedUser.id);
      if (!admin || !admin.isActive) throw new Error('ACCOUNT_INACTIVE');
      const membership = await identity.addMembership({ userId: admin.id, organizationId: org.id,
        role: 'ORG_ADMIN', isDefault: true, status: 'ACTIVE' });
      return { org, admin, membership };
    });

    db.logAction(org.id, admin.id, admin.email, 'REGISTER_SCHOOL', 'Organization', org.id, {
      schoolName,
      slug: cleanSlug,
    }, req.ip);

    const token = generateToken(admin, org.id, membership.role, membership.id, 'ORGANIZATION');

    return res.json({
      success: true,
      token,
      user: (await formatUserResponse({ ...admin, globalRole: globalRoleOf(admin), organizationId: org.id, role: membership.role, classroomId: undefined, studentIdNumber: undefined, teacherSpecialization: undefined })),
      organization: org,
      activeContext: { type: 'ORGANIZATION', organizationId: org.id, organization: org, membershipId: membership.id, role: membership.role, isPersonal: false },
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// ====================================================================
// 9. INVITATIONS SYSTEM
// ====================================================================

// Bound the lifetime before persisting an invitation code.
const getInstitutionInvitationExpiry = (expiresInDays: unknown) => {
  const inviteLifetimeDays = Number(expiresInDays);
  if (!Number.isSafeInteger(inviteLifetimeDays) || inviteLifetimeDays < 1 || inviteLifetimeDays > 30) return undefined;
  return new Date(Date.now() + inviteLifetimeDays * 24 * 60 * 60 * 1000).toISOString();
};

const sanitizeOptionalInvitationField = (value: unknown) => value ? sanitizeString(value) : undefined;

type InstitutionInvitationInput =
  | { ok: false; error: string; message?: string }
  | {
    ok: true;
    normalizedEmail: string;
    role: UserRole;
    recipientName?: string;
    classroomId?: string;
    teacherSpecialization?: string;
    studentIdNumber?: string;
    expiresAt: string;
  };

const validateInstitutionInvitationInput = async (
  body: Record<string, unknown> | null | undefined,
  organizationId: string,
): Promise<InstitutionInvitationInput> => {
  const { email, role, fullName, classroomId, teacherSpecialization, studentIdNumber, expiresInDays = 7 } = body || {};
  if (!email || !role) {
    return { ok: false, error: 'MISSING_FIELDS', message: 'البريد الإلكتروني والدور مطلوبين' };
  }

  const normalizedEmail = sanitizeString(email).toLowerCase();
  if (!isValidEmail(normalizedEmail)) {
    return { ok: false, error: 'INVALID_EMAIL', message: 'صيغة البريد الإلكتروني غير صالحة' };
  }
  const validRoles: UserRole[] = ['ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'];
  if (!validRoles.includes(role as UserRole)) {
    return { ok: false, error: 'INVALID_ROLE', message: 'الدور المحدد غير صالح' };
  }
  if ((role !== 'STUDENT' && (classroomId || studentIdNumber))
      || (role !== 'TEACHER' && teacherSpecialization)) {
    return { ok: false, error: 'ROLE_FIELDS_MISMATCH', message: 'بيانات الدعوة الأكاديمية لا تطابق الدور المحدد' };
  }
  if (classroomId && (typeof classroomId !== 'string' || !(await identity.isClassroomInOrg(classroomId, organizationId)))) {
    return { ok: false, error: 'INVALID_CLASSROOM', message: 'الشعبة المحددة غير موجودة في المؤسسة' };
  }
  const expiresAt = getInstitutionInvitationExpiry(expiresInDays);
  if (!expiresAt) return { ok: false, error: 'INVALID_INVITATION_EXPIRY' };

  return {
    ok: true,
    normalizedEmail,
    role: role as UserRole,
    recipientName: sanitizeOptionalInvitationField(fullName),
    classroomId: typeof classroomId === 'string' ? classroomId : undefined,
    teacherSpecialization: sanitizeOptionalInvitationField(teacherSpecialization),
    studentIdNumber: sanitizeOptionalInvitationField(studentIdNumber),
    expiresAt,
  };
};

const sendInstitutionInvitationEmail = async (
  email: string, recipientName: string | undefined, inviteCode: string, role: UserRole, orgName: string,
) => {
  try {
    const delivery = await emailService.sendSchoolInvitationEmail({
      to: email, recipientName, inviteCode, role, orgName,
    });
    return delivery.success;
  } catch {
    return false;
  }
};


// POST /api/v1/auth/invitations
authRouter.post(
  '/invitations',
  requireAuth,
  requireOrg,
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']),
  inviteLimiter,
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { organization, user: actor } = req;
      if (!actor) return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
      if (!organization) return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP' });
      const input = await validateInstitutionInvitationInput(req.body, organization.id);
      if (!input.ok) {
        const { error, message } = input;
        return res.status(400).json({ success: false, error, ...(message ? { message } : {}) });
      }
      const { normalizedEmail, role, recipientName, classroomId, teacherSpecialization, studentIdNumber, expiresAt } = input;

      const created = await createInstitutionInvitation({
        organizationId: organization.id,
        createdBy: actor.id,
        actorEmail: actor.email,
        ipAddress: req.ip,
        email: normalizedEmail,
        role: role as UserRole,
        fullName: recipientName,
        classroomId,
        teacherSpecialization,
        studentIdNumber,
        expiresAt,
      });
      if (created.status === 'ALREADY_MEMBER') {
        return res.status(400).json({
          success: false,
          error: 'USER_EXISTS',
          message: 'المستخدم مسجل بالفعل في هذه المدرسة',
        });
      }
      if (created.status === 'INVITATION_ALREADY_PENDING') {
        return res.status(409).json({
          success: false,
          error: 'INVITATION_ALREADY_PENDING',
          message: 'توجد دعوة صالحة لهذا البريد في المؤسسة. انسخ رابط الدعوة الحالية أو ألغها قبل إعادة الإصدار.',
        });
      }
      const invitation = created.invitation;
      const inviteCode = invitation.inviteCode;

      // The invite and its durable audit event committed together inside
      // createInstitutionInvitation; delivery is attempted only afterwards.
      // Serverless runtimes may stop after responding. Wait for the provider
      // before reporting email status; a failed send must not delete the
      // already created invitation or cause a retry to create duplicates.
      const emailSent = await sendInstitutionInvitationEmail(
        normalizedEmail, recipientName, inviteCode, role, organization.name,
      );

      return res.json({
        success: true,
        emailSent,
        data: {
          ...invitation,
          inviteLink: `/platform/invite/${inviteCode}`,
        },
      });
    } catch {
      return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    }
  }
);

// GET /api/v1/auth/invitations/pending-for-me
// Personal-context endpoint: invitations are scoped exclusively to the authenticated identity email.
authRouter.get('/invitations/pending-for-me', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const user = await identity.getUserById(req.user!.id);
    if (!user?.email) return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    // A registered email address is not proof of inbox ownership. Exposing
    // invitation codes before verification would let an impersonator claim
    // institutional invitations intended for someone else's mailbox.
    if (user.emailVerified !== true) {
      return res.status(403).json({ success: false, error: 'EMAIL_VERIFICATION_REQUIRED',
        message: 'وثّق بريد حسابك أولًا لعرض الدعوات المرتبطة به.' });
    }
    const invitations = await identity.getPendingInvitationsByEmail(user.email);
    const candidates = await Promise.all(invitations.map(async (invitation) => {
      const organization = await identity.getOrganizationById(invitation.organizationId);
      // An inactive/deleted tenant cannot accept new members. Do not display
      // its stale invitation as a usable action in an independent learner's space.
      if (!organization?.isActive) return null;
      const existingMembership = await identity.getMembership(user.id, invitation.organizationId);
      if (existingMembership?.status === 'ACTIVE') return null;
      return {
        code: invitation.inviteCode,
        organizationId: invitation.organizationId,
        organizationName: organization.name,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
      };
    }));
    return res.json({ success: true, data: candidates.filter((item) => item !== null) });
  } catch (error) {
    console.error('[Auth] Failed to list personal pending invitations:', error);
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET /api/v1/auth/invitations
authRouter.get(
  '/invitations',
  requireAuth,
  requireOrg,
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const invitations = (await identity.getInvitationsByOrg(req.organization!.id));
      return res.json({
        success: true,
        data: invitations,
      });
    } catch {
      return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    }
  }
);

// DELETE /api/v1/auth/invitations/:id
authRouter.delete(
  '/invitations/:id',
  requireAuth,
  requireOrg,
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { id } = req.params;
      const organization = req.organization;
      const actor = req.user;
      if (!organization) return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP' });
      if (!actor) return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
      const organizationId = organization.id;
      const revoked = await identity.transaction(async (connection) => {
        const removed = await identity.revokeInvitation(id, organizationId);
        if (!removed) return false;
        await recordAuditLog({
          organizationId,
          userId: actor.id,
          userEmail: actor.email,
          action: 'REVOKE_INVITATION',
          resourceType: 'Invitation',
          resourceId: id,
          details: { revoked: true },
          ipAddress: req.ip,
        }, connection);
        return true;
      }, organizationId, actor.id);
      if (!revoked) {
        return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'الدعوة غير موجودة' });
      }
      return res.json({ success: true, message: 'Invitation revoked successfully' });
    } catch {
      return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    }
  }
);

// Treat invalid timestamps as expired. Otherwise NaN comparisons could
// accidentally make malformed legacy invitations usable in the memory adapter.
const isExpiredInstitutionInvitation = (expiresAt: string) => {
  const expiry = Date.parse(expiresAt);
  return !Number.isFinite(expiry) || expiry <= Date.now();
};

// GET /api/v1/auth/invitations/verify
authRouter.get('/invitations/verify', verifyInviteLimiter, async (req: express.Request, res: express.Response) => {
  try {
    const rawCode = req.query.code;
    if (typeof rawCode !== 'string' || !rawCode.trim() || rawCode.length > 128) {
      return res.status(400).json({ success: false, error: 'CODE_REQUIRED', message: 'رمز الدعوة مطلوب' });
    }
    const code = rawCode.trim();
    res.setHeader('Cache-Control', 'no-store');

    const invitation = (await identity.getInvitationByCode(code));
    if (!invitation) {
      return res.status(404).json({ success: false, error: 'INVALID_CODE', message: 'رمز الدعوة غير صحيح أو غير موجود' });
    }

    if (invitation.isUsed) {
      return res.status(400).json({ success: false, error: 'ALREADY_USED', message: 'تم استخدام رمز الدعوة هذا مسبقاً' });
    }

    if (isExpiredInstitutionInvitation(invitation.expiresAt)) {
      return res.status(400).json({ success: false, error: 'EXPIRED', message: 'انتهت صلاحية رمز الدعوة' });
    }

    const org = await identity.getOrganizationById(invitation.organizationId);
    if (!org?.isActive) {
      return res.status(404).json({ success: false, error: 'ORGANIZATION_INACTIVE' });
    }

    return res.json({
      success: true,
      data: {
        code: invitation.inviteCode,
        email: invitation.email,
        fullName: invitation.fullName,
        role: invitation.role,
        classroomName: invitation.classroomName,
        teacherSpecialization: invitation.teacherSpecialization,
        organization: {
          id: org?.id,
          name: org?.name,
          slug: org?.slug,
          logoUrl: org?.logoUrl,
        },
        expiresAt: invitation.expiresAt,
      },
    });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

/**
 * Persist one acceptance event in the same identity transaction that consumes
 * the invitation and changes membership. Invitation bearer codes and recipient
 * addresses are deliberately omitted from audit metadata.
 */
const recordInvitationAcceptance = async (
  invitation: { id: string; organizationId: string; role: UserRole },
  actorId: string,
  action: 'ACCEPT_INVITATION' | 'JOIN_SCHOOL_INVITATION',
  ipAddress: string | undefined,
  connection?: IdentityConnection,
) => {
  if (connection) {
    // A public invitation lookup begins unbound. Bind the already verified
    // invitation tenant before inserting the RLS-protected audit event, on
    // the SAME transaction connection that consumed the invitation.
    await connection.query(
      "SELECT set_config('app.current_tenant_id',$1,true), set_config('app.current_user_id',$2,true)",
      [invitation.organizationId, actorId],
    );
  }
  await recordAuditLog({
    organizationId: invitation.organizationId,
    userId: actorId,
    action,
    resourceType: 'User',
    resourceId: actorId,
    details: { invitationId: invitation.id, role: invitation.role },
    ipAddress,
  }, connection);
};

type InviteAcceptanceInput =
  | { ok: true; code: string; fullName: string | undefined; password: string }
  | { ok: false; error: 'MISSING_FIELDS' | 'WEAK_PASSWORD'; message: string };

const isValidInvitationCode = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim()) && value.length <= 128;

const isValidInvitationPassword = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

const parseInviteAcceptanceInput = (body: unknown): InviteAcceptanceInput => {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'MISSING_FIELDS', message: 'رمز الدعوة وكلمة المرور مطلوبان' };
  }
  const { code: rawCode, fullName, password } = body as Record<string, unknown>;
  if (!isValidInvitationCode(rawCode) || !isValidInvitationPassword(password)) {
    return { ok: false, error: 'MISSING_FIELDS', message: 'رمز الدعوة وكلمة المرور مطلوبان' };
  }
  if (!validatePasswordStrength(password).isValid) {
    return { ok: false, error: 'WEAK_PASSWORD', message: 'كلمة المرور يجب أن لا تقل عن 8 أحرف' };
  }
  return {
    ok: true,
    code: rawCode.trim(),
    fullName: typeof fullName === 'string' ? fullName : undefined,
    password,
  };
};

const mapInviteAcceptanceError = (error: unknown) => {
  const code = error instanceof Error ? error.message : '';
  const invalidInvitationCodes = new Set([
    'INVALID_CODE', 'ALREADY_USED', 'EXPIRED', 'ORGANIZATION_INACTIVE', 'INVITATION_ALREADY_USED',
  ]);
  if (invalidInvitationCodes.has(code)) {
    return { status: code === 'INVALID_CODE' ? 404 : 400, error: code };
  }
  if (code === 'LOGIN_REQUIRED_FOR_EXISTING_IDENTITY') {
    return {
      status: 409,
      error: code,
      message: 'يوجد حساب رتقاء بهذا البريد بالفعل. سجّل الدخول بالبريد المدعو ثم استخدم رمز الدعوة للانضمام إلى المؤسسة.',
    };
  }
  return { status: 500, error: 'SERVER_ERROR' };
};

const loadNewAccountInvitation = async (code: string) => {
  const invitation = await identity.getInvitationByCodeForUpdate(code);
  if (!invitation) throw new Error('INVALID_CODE');
  if (invitation.isUsed) throw new Error('ALREADY_USED');
  if (isExpiredInstitutionInvitation(invitation.expiresAt)) throw new Error('EXPIRED');

  const invitedOrganization = await identity.getOrganizationById(invitation.organizationId);
  if (!invitedOrganization?.isActive) throw new Error('ORGANIZATION_INACTIVE');
  if (await identity.findUserByEmail(invitation.email)) throw new Error('LOGIN_REQUIRED_FOR_EXISTING_IDENTITY');
  return invitation;
};

const createInvitedAccount = (
  code: string,
  fullName: string | undefined,
  passwordHash: string,
  ipAddress: string | undefined,
) => identity.transaction(async (connection) => {
  const invitation = await loadNewAccountInvitation(code);
  const resolvedName = fullName
    ? sanitizeString(fullName)
    : invitation.fullName || invitation.email.split('@')[0];
  const newUser = await identity.createUser({
    organizationId: invitation.organizationId,
    email: invitation.email,
    fullName: resolvedName,
    passwordHash,
    role: invitation.role,
    classroomId: invitation.classroomId,
    teacherSpecialization: invitation.teacherSpecialization,
    studentIdNumber: invitation.studentIdNumber || (invitation.role === 'STUDENT' ? `STD-${Date.now().toString().slice(-5)}` : undefined),
    // Invitation codes are visible to the issuing tenant administrator and
    // therefore are not proof of global email ownership.
    emailVerified: false,
    authProviders: ['email'],
    isActive: true,
  });
  if (!(await identity.markInvitationUsed(invitation.id, invitation.organizationId))) {
    throw new Error('INVITATION_ALREADY_USED');
  }
  await recordInvitationAcceptance(invitation, newUser.id, 'ACCEPT_INVITATION', ipAddress, connection);
  return { invitation, newUser };
});

const buildAcceptedInvitationResponse = async (
  invitation: Awaited<ReturnType<typeof createInvitedAccount>>['invitation'],
  newUser: Awaited<ReturnType<typeof createInvitedAccount>>['newUser'],
) => {
  const organization = await identity.getOrganizationById(invitation.organizationId);
  const acceptedMembership = await identity.getMembership(newUser.id, invitation.organizationId);
  if (!acceptedMembership || acceptedMembership.status !== 'ACTIVE') {
    throw new Error('MEMBERSHIP_NOT_ACTIVE');
  }
  const token = generateToken(newUser, invitation.organizationId, acceptedMembership.role,
    acceptedMembership.id, 'ORGANIZATION');

  return {
    success: true,
    token,
    user: await formatUserResponse(newUser),
    organization,
    activeContext: {
      type: 'ORGANIZATION',
      organizationId: invitation.organizationId,
      organization,
      membershipId: acceptedMembership.id,
      role: acceptedMembership.role,
      isPersonal: false,
    },
  };
};

const sendInviteAcceptanceFailure = (error: unknown, res: express.Response) => {
  const failure = mapInviteAcceptanceError(error);
  return res.status(failure.status).json({
    success: false,
    error: failure.error,
    ...('message' in failure ? { message: failure.message } : {}),
  });
};

// POST /api/v1/auth/invitations/accept
authRouter.post('/invitations/accept', acceptInviteLimiter, async (req: express.Request, res: express.Response) => {
  try {
    const input = parseInviteAcceptanceInput(req.body);
    if (!input.ok) {
      return res.status(400).json({ success: false, error: input.error, message: input.message });
    }

    const passwordHash = hashPassword(input.password);
    const { invitation, newUser } = await createInvitedAccount(
      input.code, input.fullName, passwordHash, req.ip,
    );
    return res.json(await buildAcceptedInvitationResponse(invitation, newUser));
  } catch (error) {
    return sendInviteAcceptanceFailure(error, res);
  }
});

type JoinableInstitutionInvitation = NonNullable<Awaited<ReturnType<typeof loadJoinableInvitation>>>;

const loadJoinableInvitation = async (inviteCode: string) => {
  const invitation = await identity.getInvitationByCodeForUpdate(inviteCode);
  if (!invitation) throw new Error('INVALID_CODE');
  if (invitation.isUsed) throw new Error('ALREADY_USED');
  if (isExpiredInstitutionInvitation(invitation.expiresAt)) throw new Error('EXPIRED');
  const organization = await identity.getOrganizationById(invitation.organizationId);
  if (!organization?.isActive) throw new Error('ORGANIZATION_INACTIVE');
  return invitation;
};

const assertExistingAccountCanJoin = async (
  userId: string,
  invitation: JoinableInstitutionInvitation,
) => {
  const account = await identity.getUserById(userId);
  if (!account?.isActive) throw new Error('ACCOUNT_INACTIVE');
  if (account.emailVerified !== true) throw new Error('EMAIL_VERIFICATION_REQUIRED');
  if (invitation.email.trim().toLowerCase() !== account.email.trim().toLowerCase()) {
    throw new Error('INVITATION_EMAIL_MISMATCH');
  }
  const existingMembership = await identity.getMembership(userId, invitation.organizationId);
  if (existingMembership?.status === 'ACTIVE') throw new Error('ALREADY_MEMBER');
};

const acceptInvitationForExistingAccount = (
  inviteCode: string,
  userId: string,
  ipAddress: string | undefined,
) => identity.transaction(async (connection) => {
  const invitation = await loadJoinableInvitation(inviteCode);
  await assertExistingAccountCanJoin(userId, invitation);
  await identity.addMembership({
    userId,
    organizationId: invitation.organizationId,
    role: invitation.role,
    isDefault: !(await identity.getMembershipsByUserId(userId)).some((membership) => membership.status === 'ACTIVE'),
    status: 'ACTIVE',
    classroomId: invitation.classroomId,
    teacherSpecialization: invitation.teacherSpecialization,
    studentIdNumber: invitation.studentIdNumber,
  });
  if (!(await identity.markInvitationUsed(invitation.id, invitation.organizationId))) {
    throw new Error('INVITATION_ALREADY_USED');
  }
  await recordInvitationAcceptance(invitation, userId, 'JOIN_SCHOOL_INVITATION', ipAddress, connection);
  return invitation;
});

// POST /api/v1/auth/join-school (Authenticated user joins school using invite code)
authRouter.post('/join-school', requireAuth, acceptInviteLimiter, async (req: PlatformRequest, res: express.Response) => {
  try {
    const rawInviteCode = req.body?.inviteCode;
    const user = req.user;

    if (!user) {
      return res.status(401).json({ success: false, error: 'UNAUTHORIZED', message: 'يرجى تسجيل الدخول أولاً' });
    }

    if (typeof rawInviteCode !== 'string' || !rawInviteCode.trim() || rawInviteCode.length > 128) {
      return res.status(400).json({ success: false, error: 'CODE_REQUIRED', message: 'رمز الدعوة مطلوب' });
    }
    const inviteCode = rawInviteCode.trim();

    const invitation = await acceptInvitationForExistingAccount(inviteCode, user.id, req.ip);

    const updatedUser = (await identity.getUserById(user.id))!;
    const activeMembership = (await identity.getMembership(user.id, invitation.organizationId))!;
    const contextUser: User = {
      ...updatedUser,
      organizationId: invitation.organizationId,
      role: activeMembership.role,
      classroomId: activeMembership.classroomId,
      studentIdNumber: activeMembership.studentIdNumber,
      teacherSpecialization: activeMembership.teacherSpecialization,
    };
    const org = (await identity.getOrganizationById(invitation.organizationId));
    const token = generateToken(updatedUser, invitation.organizationId, activeMembership.role,
      activeMembership.id, 'ORGANIZATION');

    return res.json({
      success: true,
      token,
      user: (await formatUserResponse({ ...contextUser, globalRole: globalRoleOf(updatedUser) })),
      organization: org,
      activeContext: { type: 'ORGANIZATION', organizationId: invitation.organizationId, organization: org, membershipId: activeMembership.id, role: activeMembership.role, isPersonal: false },
      message: `تم الانضمام بنجاح إلى المؤسسة: ${org?.name}`,
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (['INVALID_CODE', 'ALREADY_USED', 'EXPIRED', 'ORGANIZATION_INACTIVE', 'ALREADY_MEMBER', 'INVITATION_ALREADY_USED'].includes(code)) {
      return res.status(code === 'INVALID_CODE' ? 404 : 400).json({ success: false, error: code });
    }
    if (code === 'EMAIL_VERIFICATION_REQUIRED') {
      return res.status(403).json({ success: false, error: code, message: 'وثّق بريد الحساب أولًا لقبول الدعوة المرتبطة به.' });
    }
    if (code === 'ACCOUNT_INACTIVE') return res.status(403).json({ success: false, error: code });
    if (code === 'INVITATION_EMAIL_MISMATCH') return res.status(403).json({ success: false, error: code });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
