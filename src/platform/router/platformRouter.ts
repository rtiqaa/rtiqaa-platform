import { PlatformPage, UserRole, ActiveContext, GlobalRole, OrganizationMembership } from '../types';

export interface PlatformRoute {
  isPlatform: boolean;
  page: PlatformPage;
  /** Unknown /platform or /app page slug; never silently render dashboard. */
  invalidPage?: string;
  subPage?: string;
  id?: string;
  query: Record<string, string>;
  fullPath: string;
}

const VALID_PLATFORM_PAGES: PlatformPage[] = [
  'setup-account',
  'reset-password',
  'verify-email',
  'accept-invite',
  'personal',
  'service-directory',
  'roadmap',
  'dashboard',
  'onboarding',
  'users',
  'students',
  'academic',
  'courses',
  'course-detail',
  'lessons',
  'library',
  'assignments',
  'gradebook',
  'attendance',
  'ai-assistant',
  'settings',
  'quiz-author',
  'quiz-review',
  'quizzes',
  'quiz-attempt',
  'catalog',
  'catalog-item',
  'learning-paths', 'skills-portfolio', 'lifelong-learning', 'offline-learning', 'learning-analytics',
  'game-center', 'challenges', 'leaderboards',
  'competitions', 'tournaments',
  'smart-tutor', 'content-creator-ai',
  'certificates', 'badges',
  'community', 'study-groups',
  'content-studio',
  'institutions', 'corporate-training', 'university-programs', 'institution-timetables', 'institution-operations',
  'global-curricula',
  'parent-portal',
  'subscriptions', 'store', 'integrations',
  'user-profile', 'achievements', 'family-safety',
  'help-center', 'service-status',
  'global-admin'
];

// Role-based route authorization matrix
export const ROLE_ROUTE_PERMISSIONS: Record<PlatformPage, UserRole[]> = {
  'setup-account': [],
  'reset-password': [],
  'verify-email': [],
  'accept-invite': [],
  personal: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'service-directory': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  roadmap: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  dashboard: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  'ai-assistant': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  courses: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT'],
  'course-detail': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT'],
  lessons: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT'],
  library: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  assignments: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT'],
  gradebook: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  attendance: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  students: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER'],
  users: ['SUPER_ADMIN', 'ORG_ADMIN'],
  academic: ['SUPER_ADMIN', 'ORG_ADMIN'],
  settings: ['SUPER_ADMIN', 'ORG_ADMIN'],
  onboarding: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'quiz-author': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER'],
  'quiz-review': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER'],
  quizzes: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT'],
  'quiz-attempt': ['STUDENT'],
  catalog: ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'catalog-item': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'learning-paths': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PENDING'],
  'skills-portfolio': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PENDING'],
  'lifelong-learning': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'offline-learning': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'learning-analytics': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'game-center': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'challenges': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PENDING'],
  'leaderboards': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PENDING'],
  'competitions': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'tournaments': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'smart-tutor': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PENDING'],
  'content-creator-ai': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER'],
  'certificates': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PENDING'],
  'badges': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PENDING'],
  'community': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING'],
  'study-groups': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PENDING'],
  'content-studio': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER'],
  'institutions': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'corporate-training': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'university-programs': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  'institution-timetables': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT'],
  'institution-operations': ['SUPER_ADMIN', 'ORG_ADMIN'],
  'global-curricula': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'parent-portal': ['SUPER_ADMIN', 'PARENT'],
  'subscriptions': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'store': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  integrations: ['SUPER_ADMIN', 'ORG_ADMIN'],
  'user-profile': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING'],
  'achievements': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PENDING'],
  'family-safety': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'help-center': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'service-status': ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'],
  'global-admin': ['SUPER_ADMIN']
};

/** Public discovery routes only: account and organization setup require a signed-in session. */
export const PUBLIC_PAGES = new Set<PlatformPage>([
  'accept-invite',
  'service-directory',
  'roadmap',
  'catalog',
  'catalog-item',
  'global-curricula',
  'institutions',
  'corporate-training',
  'subscriptions',
  'store',
  'competitions',
  'tournaments',
  'game-center',
  'help-center',
  'service-status',
]);

/** Keep public discovery out of the post-login redirect queue without dropping account deep links. */
export function shouldRememberIntendedDestination(route: PlatformRoute, pathname: string): boolean {
  if (!route.isPlatform || route.invalidPage) return false;
  // Root entry URLs are not protected destinations. A legacy hash deep link,
  // however, can have '/' or '/platform' outside the hash while its effective
  // route is an institutional or personal page that must survive login.
  const isRootEntry = /^\/(?:platform|app)\/?$/.test(pathname);
  const isRootRoute = /^\/(?:platform|app)\/?$/.test(route.fullPath);
  if (isRootEntry && isRootRoute) return false;
  if (route.page === 'setup-account' || route.page === 'reset-password' || route.page === 'verify-email') return false;
  // Explicit sign-in/registration entry points are not protected destinations.
  // Saving this URL would overwrite a pending invitation deep link that the
  // caller already stored before asking the visitor to sign in.
  if (route.page === 'dashboard' && (route.query.mode === 'login' || route.query.mode === 'register')) return false;
  return !PUBLIC_PAGES.has(route.page);
}

export function isRouteAllowedForRole(page: PlatformPage, role?: UserRole): boolean {
  if (!role) return false;
  if (role === 'GUEST') {
    return PUBLIC_PAGES.has(page);
  }
  const allowed = ROLE_ROUTE_PERMISSIONS[page];
  if (!allowed) return false;
  return allowed.includes(role);
}

export const INSTITUTIONAL_PAGES = new Set<PlatformPage>([
  'dashboard', 'courses', 'course-detail', 'lessons', 'library', 'assignments',
  'gradebook', 'attendance', 'students', 'users', 'academic', 'settings',
  'quiz-author', 'quiz-review', 'quizzes', 'quiz-attempt', 'ai-assistant',
  'content-creator-ai', 'content-studio', 'parent-portal',
  'university-programs', 'institution-timetables', 'institution-operations', 'integrations',
]);

/**
 * Select only a current membership whose institutional role can open the intended
 * page. Ambiguous memberships require an explicit choice in personal space.
 * This is a UI decision; the server must still authorize the tenant and role.
 */
export function chooseMembershipForPage<T extends Pick<OrganizationMembership, 'id' | 'role' | 'status' | 'isDefault'>>(
  memberships: readonly T[] | undefined,
  page: PlatformPage
): T | undefined {
  if (!INSTITUTIONAL_PAGES.has(page)) return undefined;
  const eligible = (memberships || []).filter(
    (membership) => Boolean(membership.id) && membership.status === 'ACTIVE'
      && isRouteAllowedForRole(page, membership.role)
  );
  const defaults = eligible.filter((membership) => membership.isDefault);
  // Conflicting defaults are ambiguous tenant identities, not a reason to
  // silently pick the first institution.
  if (defaults.length > 1) return undefined;
  return defaults[0] || (eligible.length === 1 ? eligible[0] : undefined);
}

/** Planned personal journeys must not inherit institutional membership permissions.
 * Public discovery (including the planned game center) and the existing shared
 * profile dialog are intentionally excluded.
 */
export const PERSONAL_ONLY_VISION_PAGES = new Set<PlatformPage>([
  'learning-paths', 'skills-portfolio', 'challenges', 'leaderboards',
  'smart-tutor', 'certificates', 'badges', 'community', 'study-groups',
  'achievements', 'lifelong-learning', 'offline-learning',
  'learning-analytics', 'family-safety',
]);
const PERSONAL_SERVICE_PAGES = new Set<PlatformPage>([
  'learning-paths', 'skills-portfolio', 'game-center', 'challenges',
  'leaderboards', 'smart-tutor', 'certificates', 'badges', 'community',
  'study-groups', 'user-profile', 'achievements',
  'lifelong-learning', 'offline-learning', 'learning-analytics', 'family-safety',
]);

function hasInstitutionalAccess(page: PlatformPage, context: ActiveContext): boolean {
  if (context.type !== 'ORGANIZATION' || !context.organizationId) return false;
  if (context.role !== 'SUPER_ADMIN' && !context.membershipId) return false;
  return context.role !== 'USER' && isRouteAllowedForRole(page, context.role as UserRole);
}

function hasPersonalServiceAccess(page: PlatformPage, context: ActiveContext, userRole?: UserRole): boolean {
  if (!PERSONAL_SERVICE_PAGES.has(page)) return false;
  if (context.role === 'USER' || context.role === 'SUPER_ADMIN') return true;
  return isRouteAllowedForRole(page, (context.role as UserRole) || userRole);
}

/** UI navigation guard only; the server remains authoritative for tenant and role permissions. */
export const isRouteAllowedForContext = (
  page: PlatformPage,
  context: ActiveContext | null | undefined,
  userRole?: UserRole,
  globalRole?: GlobalRole
): boolean => {
  // Personal records and organization setup must never be marked public merely because
  // they are reachable from the global discovery shell. Server guards still apply.
  if (page === 'personal' || page === 'onboarding') return Boolean(context);
  if (PUBLIC_PAGES.has(page)) return true;
  // Institutional SUPER_ADMIN does not imply global platform privilege.
  if (page === 'global-admin') return Boolean(context) && globalRole === 'SUPER_ADMIN';
  if (!context) return false;
  if (INSTITUTIONAL_PAGES.has(page)) return hasInstitutionalAccess(page, context);
  if (context.type === 'PERSONAL') return hasPersonalServiceAccess(page, context, userRole);
  if (PERSONAL_ONLY_VISION_PAGES.has(page)) return false;
  return context.role !== 'USER' && isRouteAllowedForRole(page, context.role as UserRole);
};

/**
 * Parses query string into key-value map
 */
export function parseQueryString(search: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(search));
}

function decodeSegment(segment: string): string {
  try { return decodeURIComponent(segment); } catch { return segment; }
}

/**
 * Parses the current window.location or arbitrary URL path into a typed PlatformRoute
 */
export function parsePlatformRoute(loc?: { pathname: string; hash: string; search: string }): PlatformRoute {
  const targetLoc = loc || (typeof window !== 'undefined' ? window.location : { pathname: '/', hash: '', search: '' });

  const locationUrl = new URL(targetLoc.pathname || '/', 'https://rtiqa.invalid');
  if (targetLoc.search) locationUrl.search = targetLoc.search;
  const hash = (targetLoc.hash || locationUrl.hash).replace(/^#\/?/, '');
  const routeUrl = /^(platform|app)(?:\/|\?|$)/.test(hash)
    ? new URL('/' + hash, locationUrl.origin)
    : locationUrl;
  const raw = routeUrl.pathname;
  const query = { ...parseQueryString(locationUrl.search), ...parseQueryString(routeUrl.search) };

  // Strip leading slash
  const cleaned = raw.startsWith('/') ? raw.substring(1) : raw;
  const segments = cleaned.split('/').filter(Boolean);

  const isPlatform = segments[0] === 'platform' || segments[0] === 'app';
  if (!isPlatform) {
    return {
      isPlatform: false,
      page: 'dashboard',
      query,
      fullPath: raw,
    };
  }

  // Both historical invitation links are public landing pages. Only the
  // authenticated accept/join APIs can grant an institutional membership.
  if (segments[1] === 'invite' || segments[1] === 'join') {
    const code = segments[1] === 'invite' && segments[2] ? decodeSegment(segments[2]) : query.code;
    return {
      isPlatform: true,
      page: 'accept-invite',
      query: { ...query, ...(code ? { code } : {}) },
      fullPath: raw,
    };
  }

  // segments[0] is 'platform' or 'app'
  const pageCandidate = segments[1] as PlatformPage | undefined;
  const invalidPage = pageCandidate && !VALID_PLATFORM_PAGES.includes(pageCandidate)
    ? decodeSegment(pageCandidate) : undefined;
  let page: PlatformPage = 'dashboard';
  let subPage: string | undefined = undefined;
  let id: string | undefined = undefined;

  if (pageCandidate && VALID_PLATFORM_PAGES.includes(pageCandidate)) {
    page = pageCandidate;

    if (segments.length >= 4) {
      // e.g. /platform/library/resource/res_123 or /platform/courses/lesson/les_123
      subPage = decodeSegment(segments[2]);
      id = decodeSegment(segments[3]);
    } else if (segments.length === 3) {
      // e.g. /platform/courses/crs_123 or /platform/library/res_123
      id = decodeSegment(segments[2]);
    }
  }

  return {
    isPlatform: true,
    page,
    ...(invalidPage ? { invalidPage } : {}),
    subPage,
    id,
    query,
    fullPath: raw,
  };
}

/**
 * Builds standard clean URL path for a platform destination
 */
export function buildPlatformUrl(
  page: PlatformPage,
  detail?: { subPage?: string; id?: string; query?: Record<string, string> }
): string {
  let path = `/platform/${page}`;
  if (detail?.subPage && detail?.id) {
    path += `/${encodeURIComponent(detail.subPage)}/${encodeURIComponent(detail.id)}`;
  } else if (detail?.id) {
    path += `/${encodeURIComponent(detail.id)}`;
  }

  if (detail?.query && Object.keys(detail.query).length > 0) {
    const searchParams = new URLSearchParams();
    for (const [k, v] of Object.entries(detail.query)) {
      if (v) searchParams.set(k, v);
    }
    const qs = searchParams.toString();
    if (qs) path += `?${qs}`;
  }

  return path;
}

/**
 * Dispatches a custom routing event so React components react immediately
 */
export function dispatchPlatformRouteChange(route: PlatformRoute): void {
  if (typeof window !== 'undefined') {
    const event = new CustomEvent('rtiqa-platform-route-change', { detail: route });
    window.dispatchEvent(event);
  }
}

/**
 * Navigates to a platform destination updating browser history
 */
export function navigateToPlatform(
  page: PlatformPage,
  detail?: { subPage?: string; id?: string; query?: Record<string, string> },
  options?: { replace?: boolean; scroll?: boolean }
): void {
  if (typeof window === 'undefined') return;

  const url = buildPlatformUrl(page, detail);
  const route: PlatformRoute = {
    isPlatform: true,
    page,
    subPage: detail?.subPage,
    id: detail?.id,
    query: detail?.query || {},
    fullPath: url,
  };

  try {
    if (options?.replace) {
      window.history.replaceState({ rtiqaRoute: route }, '', url);
    } else {
      window.history.pushState({ rtiqaRoute: route }, '', url);
    }
  } catch {
    // Fallback if sandboxed iframe blocks pushState
    window.location.hash = url.replace(/^\//, '');
  }

  dispatchPlatformRouteChange(route);

  if (options?.scroll !== false) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

const INTENDED_DESTINATION_KEY = 'rtiqa_intended_path';

function isPasswordDestination(path: string): boolean {
  try {
    const url = new URL(path, 'https://rtiqa.invalid');
    const routePath = url.hash.replace(/^#\/?/, '/');
    return /^\/(?:platform|app)\/(?:setup-account|reset-password|verify-email)(?:[/?#]|$)/.test(url.pathname)
      || /^\/(?:platform|app)\/(?:setup-account|reset-password|verify-email)(?:[/?#]|$)/.test(routePath);
  } catch { return false; }
}

function isSafeIntendedDestination(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return false;
  try {
    const url = new URL(path, 'https://rtiqa.invalid');
    if (url.origin !== 'https://rtiqa.invalid' || isPasswordDestination(path)) return false;
    const route = parsePlatformRoute({ pathname: url.pathname, search: url.search, hash: url.hash });
    // Use the effective route path for legacy hash navigation too. Otherwise
    // /#/platform/unknown would silently restore the default dashboard.
    const hashRoute = /^#\/?(?:platform|app)(?:\/|\?|$)/.test(url.hash);
    // A hash route is valid only when attached to the website/platform entry.
    if (hashRoute && !['/', '/platform', '/platform/', '/app', '/app/'].includes(url.pathname)) return false;
    const effectivePath = (hashRoute ? url.hash.replace(/^#\/?/, '/') : url.pathname).split(/[?#]/)[0];
    const segments = effectivePath.split('/').filter(Boolean);
    if ((segments[0] !== 'platform' && segments[0] !== 'app')
      || !segments[1] || segments[1] !== route.page) return false;
    // Explicit login/register from a published lesson must return to that lesson.
    // Ordinary public discovery is still NOT remembered automatically.
    if (route.page === 'catalog-item') return Boolean(route.id);
    if (route.page === 'accept-invite') return Boolean(route.query.code);
    return shouldRememberIntendedDestination(route, url.pathname);
  } catch {
    return false;
  }
}

export function setIntendedDestination(path: string): void {
  if (typeof window === 'undefined') return;
  if (!isSafeIntendedDestination(path)) return;
  try {
    sessionStorage.setItem(INTENDED_DESTINATION_KEY, path);
  } catch {
    // Ignore storage restrictions
  }
}

export function getIntendedDestination(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const path = sessionStorage.getItem(INTENDED_DESTINATION_KEY);
    if (path && !isSafeIntendedDestination(path)) {
      sessionStorage.removeItem(INTENDED_DESTINATION_KEY);
      return null;
    }
    return path;
  } catch {
    return null;
  }
}

export function clearIntendedDestination(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(INTENDED_DESTINATION_KEY);
  } catch {
    // Ignore storage restrictions
  }
}
