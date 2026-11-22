import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURE_REGISTRY,
  FEATURE_CATEGORIES,
  getFeaturesForUser,
  getMissingDetailParent,
  type FeatureCategory,
} from '../src/platform/registry/FeatureRegistry.ts';
import {
  isRouteAllowedForRole,
  chooseMembershipForPage,
  isRouteAllowedForContext,
  parsePlatformRoute,
  buildPlatformUrl,
  PERSONAL_ONLY_VISION_PAGES,
  ROLE_ROUTE_PERMISSIONS,
  PUBLIC_PAGES,
  INSTITUTIONAL_PAGES,
} from '../src/platform/router/platformRouter.ts';
import type { ActiveContext, PlatformPage } from '../src/platform/types.ts';

describe('Global Platform Shell & Services Architecture', () => {
  it('covers all 14 vision categories with valid metadata and order', () => {
    const requiredCategories: FeatureCategory[] = [
      'CORE',
      'LEARNING',
      'GAMES',
      'COMPETITIONS',
      'AI',
      'CERTIFICATES',
      'COMMUNITY',
      'CREATORS',
      'INSTITUTIONS',
      'GLOBAL',
      'SERVICES',
      'ACCOUNT',
      'SUPPORT',
      'ADMIN',
    ];

    for (const cat of requiredCategories) {
      assert.ok(FEATURE_CATEGORIES[cat], `Missing category: ${cat}`);
      assert.ok(FEATURE_CATEGORIES[cat].label.ar, `Missing Arabic label for ${cat}`);
      assert.ok(FEATURE_CATEGORIES[cat].label.en, `Missing English label for ${cat}`);
      assert.equal(typeof FEATURE_CATEGORIES[cat].order, 'number');
    }
  });

  it('verifies that every feature in registry has complete bilingual labels, summary, and valid status', () => {
    assert.ok(FEATURE_REGISTRY.length >= 25, `Expected at least 25 features, found ${FEATURE_REGISTRY.length}`);

    const seen = new Set<PlatformPage>();
    for (const feature of FEATURE_REGISTRY) {
      assert.ok(!seen.has(feature.id), `Duplicate feature id: ${feature.id}`);
      seen.add(feature.id);
      assert.equal(feature.path, `/platform/${feature.id}`);
      assert.ok(['PUBLIC', 'PERSONAL', 'INSTITUTIONAL', 'PLATFORM_ADMIN'].includes(feature.audience));
      assert.ok(Array.isArray(feature.dependencies));
      if (feature.requiresId) assert.equal(feature.status, 'LIVE', `Contextual page ${feature.id} must map to a real page`);
      assert.ok(feature.id, 'Feature missing id');
      assert.ok(feature.label.ar, `Feature ${feature.id} missing Arabic label`);
      assert.ok(feature.label.en, `Feature ${feature.id} missing English label`);
      assert.ok(feature.summary.ar, `Feature ${feature.id} missing Arabic summary`);
      assert.ok(feature.summary.en, `Feature ${feature.id} missing English summary`);
      assert.ok(['LIVE', 'PREVIEW', 'PLANNED', 'MAINTENANCE'].includes(feature.status), `Invalid status on ${feature.id}`);
      assert.ok(FEATURE_CATEGORIES[feature.category], `Invalid category on ${feature.id}`);
    }
  });

  it('represents every routable product page except credential and organization setup flows', () => {
    const infrastructuralPages = new Set(['setup-account', 'reset-password', 'verify-email', 'onboarding', 'accept-invite']);
    const registered = new Set(FEATURE_REGISTRY.map((feature) => feature.id));
    const routablePages = new Set(Object.keys(ROLE_ROUTE_PERMISSIONS));
    for (const route of routablePages) {
      if (!infrastructuralPages.has(route)) {
        assert.ok(registered.has(route as PlatformPage), `Missing service descriptor for ${route}`);
      }
    }
    for (const serviceId of registered) {
      assert.ok(routablePages.has(serviceId), `Unroutable service descriptor: ${serviceId}`);
    }
  });

  it('accurately classifies LIVE features vs PREVIEW and PLANNED', () => {
    const liveFeatureIds = FEATURE_REGISTRY.filter((f) => f.status === 'LIVE').map((f) => f.id);
    const expectedLive: PlatformPage[] = [
      'dashboard',
      'courses',
      'lessons',
      'assignments',
      'quizzes',
      'gradebook',
      'attendance',
      'students',
      'academic',
      'settings',
      'users',
      'library',
      'catalog',
      'personal',
      'ai-assistant',
      'service-directory',
      'roadmap',
      'user-profile',
      'course-detail',
      'quiz-author',
      'quiz-review',
      'quiz-attempt',
      'catalog-item',
    ];

    for (const id of expectedLive) {
      assert.ok(liveFeatureIds.includes(id), `Expected ${id} to be LIVE in registry`);
    }

    // New/unimplemented domains must NOT be marked LIVE
    const unreadyExpected = ['game-center', 'challenges', 'tournaments', 'certificates', 'badges', 'study-groups', 'corporate-training', 'store',
      'university-programs', 'institution-timetables', 'institution-operations', 'lifelong-learning',
      'family-safety', 'learning-analytics', 'integrations', 'offline-learning'];
    for (const id of unreadyExpected) {
      const feat = FEATURE_REGISTRY.find((f) => f.id === id);
      assert.ok(feat, `Feature ${id} should exist in registry`);
      assert.notEqual(feat?.status, 'LIVE', `Feature ${id} must not be falsely marked LIVE`);
    }
  });

  it('enforces that OPEN_GUEST_PAGES strictly permits only public informational/catalog pages', () => {
    // Public pages are open
    assert.equal(PUBLIC_PAGES.has('catalog'), true);
    assert.equal(PUBLIC_PAGES.has('catalog-item'), true);
    assert.equal(PUBLIC_PAGES.has('personal'), false);
    assert.equal(PUBLIC_PAGES.has('onboarding'), false);
    assert.equal(PUBLIC_PAGES.has('global-curricula'), true);
    assert.equal(PUBLIC_PAGES.has('institutions'), true);
    assert.equal(PUBLIC_PAGES.has('subscriptions'), true);
    assert.equal(PUBLIC_PAGES.has('help-center'), true);
    assert.equal(PUBLIC_PAGES.has('service-status'), true);

    // Private account & personal data MUST NOT be in public guest pages
    assert.equal(PUBLIC_PAGES.has('user-profile'), false);
    assert.equal(PUBLIC_PAGES.has('achievements'), false);
    assert.equal(PUBLIC_PAGES.has('skills-portfolio'), false);
    assert.equal(PUBLIC_PAGES.has('certificates'), false);
    assert.equal(PUBLIC_PAGES.has('badges'), false);
    assert.equal(PUBLIC_PAGES.has('study-groups'), false);
    assert.equal(PUBLIC_PAGES.has('global-admin'), false);
    assert.equal(PUBLIC_PAGES.has('settings'), false);
    assert.equal(PUBLIC_PAGES.has('users'), false);
  });

  it('verifies role-based route permissions for GUEST, STUDENT, TEACHER and SUPER_ADMIN', () => {
    // GUEST checks
    assert.equal(isRouteAllowedForRole('catalog', 'GUEST'), true);
    assert.equal(isRouteAllowedForRole('global-curricula', 'GUEST'), true);
    assert.equal(isRouteAllowedForRole('help-center', 'GUEST'), true);
    assert.equal(isRouteAllowedForRole('user-profile', 'GUEST'), false);
    assert.equal(isRouteAllowedForRole('achievements', 'GUEST'), false);
    assert.equal(isRouteAllowedForRole('dashboard', 'GUEST'), false);
    assert.equal(isRouteAllowedForRole('global-admin', 'GUEST'), false);
    assert.equal(isRouteAllowedForRole('unknown-route' as PlatformPage, 'ORG_ADMIN'), false, 'unknown routes must deny by default');

    // STUDENT checks
    assert.equal(isRouteAllowedForRole('user-profile', 'STUDENT'), true);
    assert.equal(isRouteAllowedForRole('achievements', 'STUDENT'), true);
    assert.equal(isRouteAllowedForRole('skills-portfolio', 'STUDENT'), true);
    assert.equal(isRouteAllowedForRole('courses', 'STUDENT'), true);
    assert.equal(isRouteAllowedForRole('gradebook', 'STUDENT'), true);
    assert.equal(isRouteAllowedForRole('academic', 'STUDENT'), false);
    assert.equal(isRouteAllowedForRole('users', 'STUDENT'), false);
    assert.equal(isRouteAllowedForRole('global-admin', 'STUDENT'), false);

    // SUPER_ADMIN checks
    assert.equal(isRouteAllowedForRole('global-admin', 'SUPER_ADMIN'), true);
    assert.equal(isRouteAllowedForRole('settings', 'SUPER_ADMIN'), true);
    assert.equal(isRouteAllowedForRole('users', 'SUPER_ADMIN'), true);
  });

  it('selects only an active membership authorized for the saved institutional page', () => {
    const memberships = [
      { id: 'teacher', role: 'TEACHER', status: 'ACTIVE', isDefault: true },
      { id: 'admin', role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: false },
      { id: 'revoked-admin', role: 'ORG_ADMIN', status: 'REVOKED', isDefault: true },
    ] as const;
    assert.equal(chooseMembershipForPage(memberships, 'academic')?.id, 'admin');
    assert.equal(chooseMembershipForPage(memberships, 'dashboard')?.id, 'teacher');
    assert.equal(chooseMembershipForPage(memberships, 'catalog'), undefined);
    assert.equal(chooseMembershipForPage([memberships[0]], 'users'), undefined);
    assert.equal(chooseMembershipForPage([{ ...memberships[1], status: 'SUSPENDED' as const }], 'academic'), undefined);
    const ambiguous = [
      { id: 'first', role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: false },
      { id: 'second', role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: false },
    ] as const;
    assert.equal(chooseMembershipForPage(ambiguous, 'academic'), undefined);
    assert.equal(chooseMembershipForPage([
      { id: 'a', role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: true },
      { id: 'b', role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: true },
    ], 'academic'), undefined, 'conflicting default institutions are not safely auto-selectable');
    assert.equal(chooseMembershipForPage([
      { id: '', role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: true },
    ], 'dashboard'), undefined, 'empty membership identifiers cannot be switched');
  });

  it('enforces boundary isolation between personal and institutional contexts', () => {
    const personalContext: ActiveContext = {
      type: 'PERSONAL',
      role: 'STUDENT',
      isPersonal: true,
    };

    const institutionalContext: ActiveContext = {
      type: 'ORGANIZATION',
      organizationId: 'org_alpha',
      membershipId: 'mem_1',
      role: 'ORG_ADMIN',
      isPersonal: false,
    };

    const actualPersonalContext: ActiveContext = { type: 'PERSONAL', role: 'USER', isPersonal: true };
    assert.equal(isRouteAllowedForContext('learning-paths', actualPersonalContext, 'GUEST'), true);
    assert.equal(isRouteAllowedForContext('user-profile', actualPersonalContext, 'GUEST'), true);
    assert.equal(isRouteAllowedForContext('personal', null, 'GUEST'), false);
    assert.equal(isRouteAllowedForContext('onboarding', null, 'GUEST'), false);
    assert.equal(isRouteAllowedForContext('personal', actualPersonalContext, 'GUEST'), true);
    assert.equal(isRouteAllowedForContext('onboarding', actualPersonalContext, 'GUEST'), true);
    assert.equal(isRouteAllowedForContext('ai-assistant', actualPersonalContext, 'GUEST'), false);
    assert.equal(isRouteAllowedForContext('content-studio', actualPersonalContext, 'GUEST'), false);
    assert.equal(isRouteAllowedForContext('global-admin', actualPersonalContext, 'SUPER_ADMIN'), false);
    assert.equal(isRouteAllowedForContext('global-admin', actualPersonalContext, 'GUEST', 'SUPER_ADMIN'), true);
    assert.equal(isRouteAllowedForContext('global-admin', null, 'GUEST', 'SUPER_ADMIN'), false, 'platform admin requires an active session context');

    // In personal context:
    assert.equal(isRouteAllowedForContext('catalog', personalContext, 'STUDENT'), true);
    assert.equal(isRouteAllowedForContext('user-profile', personalContext, 'STUDENT'), true);
    assert.equal(isRouteAllowedForContext('learning-paths', personalContext, 'STUDENT'), true);
    // Institutional ops in personal context are strictly rejected
    assert.equal(isRouteAllowedForContext('courses', personalContext, 'STUDENT'), false);
    assert.equal(isRouteAllowedForContext('gradebook', personalContext, 'STUDENT'), false);
    assert.equal(isRouteAllowedForContext('attendance', personalContext, 'STUDENT'), false);
    assert.equal(isRouteAllowedForContext('academic', personalContext, 'STUDENT'), false);

    // In institutional context:
    assert.equal(isRouteAllowedForContext('dashboard', institutionalContext, 'ORG_ADMIN'), true);
    assert.equal(isRouteAllowedForContext('courses', institutionalContext, 'ORG_ADMIN'), true);
    assert.equal(isRouteAllowedForContext('academic', institutionalContext, 'ORG_ADMIN'), true);
    assert.equal(isRouteAllowedForContext('settings', institutionalContext, 'ORG_ADMIN'), true);
    assert.equal(isRouteAllowedForContext('global-admin', { ...institutionalContext, role: 'SUPER_ADMIN' }, 'SUPER_ADMIN', 'USER'), false);
  });

  it('parses platform routes for all newly introduced global shell paths', () => {
    const testCases: Array<{ path: string; expectedPage: PlatformPage; expectedId?: string }> = [
      { path: '/platform/service-directory', expectedPage: 'service-directory' },
      { path: '/platform/roadmap', expectedPage: 'roadmap' },
      { path: '/platform/game-center', expectedPage: 'game-center' },
      { path: '/platform/global-curricula', expectedPage: 'global-curricula' },
      { path: '/platform/subscriptions', expectedPage: 'subscriptions' },
      { path: '/platform/user-profile', expectedPage: 'user-profile' },
      { path: '/platform/achievements', expectedPage: 'achievements' },
      { path: '/platform/help-center', expectedPage: 'help-center' },
      { path: '/platform/service-status', expectedPage: 'service-status' },
      { path: '/platform/smart-tutor', expectedPage: 'smart-tutor' },
      { path: '/platform/content-studio', expectedPage: 'content-studio' },
      { path: '/platform/global-admin', expectedPage: 'global-admin' },
      { path: '/platform/catalog-item/lesson_456', expectedPage: 'catalog-item', expectedId: 'lesson_456' },
    ];

    for (const tc of testCases) {
      const parsed = parsePlatformRoute({ pathname: tc.path, hash: '', search: '' });
      assert.equal(parsed.isPlatform, true);
      assert.equal(parsed.page, tc.expectedPage, `Failed on path: ${tc.path}`);
      if (tc.expectedId) {
        assert.equal(parsed.id, tc.expectedId);
      }
    }
  });

  it('returns a real parent module for contextual pages with a missing record identifier', () => {
    const expected = {
      'course-detail': 'courses',
      'quiz-author': 'quizzes',
      'quiz-review': 'quizzes',
      'quiz-attempt': 'quizzes',
      'catalog-item': 'catalog',
    } as const;
    for (const [page, parent] of Object.entries(expected)) {
      assert.equal(getMissingDetailParent(page as PlatformPage), parent, page);
      assert.equal(getMissingDetailParent(page as PlatformPage, 'record-42'), undefined, page);
    }
    assert.equal(getMissingDetailParent('dashboard'), undefined);
    assert.equal(getMissingDetailParent('catalog'), undefined);
  });

  it('resolves every registered global capability through its actual typed route', () => {
    for (const feature of FEATURE_REGISTRY) {
      const route = parsePlatformRoute({ pathname: feature.path, hash: '', search: '' });
      assert.equal(route.isPlatform, true, feature.id);
      assert.equal(route.page, feature.id, feature.id);
      assert.equal(buildPlatformUrl(feature.id), feature.path, feature.id);
      if (feature.requiresId) {
        const detail = parsePlatformRoute({ pathname: feature.path + '/record-1', hash: '', search: '' });
        assert.equal(detail.page, feature.id, feature.id);
        assert.equal(detail.id, 'record-1', feature.id);
      }
    }
  });

  it('filters features accurately for users according to context and role', () => {
    // 1. Student in personal context: sees learning, games, ai, community, but no school admin ops
    const studentPersonal = getFeaturesForUser('STUDENT', true, false);
    const studentPersonalIds = studentPersonal.map((f) => f.id);
    assert.ok(studentPersonalIds.includes('catalog'));
    assert.ok(studentPersonalIds.includes('learning-paths'));
    assert.ok(studentPersonalIds.includes('game-center'));
    assert.ok(studentPersonalIds.includes('smart-tutor'));
    assert.ok(!studentPersonalIds.includes('academic'));
    assert.ok(!studentPersonalIds.includes('settings'));
    assert.ok(!studentPersonalIds.includes('global-admin'));

    // A valid institution session must not list personal-only future services.
    const institutionAdmin = getFeaturesForUser('ORG_ADMIN', false, false).map((feature) => feature.id);
    const organization: ActiveContext = {
      type: 'ORGANIZATION', role: 'ORG_ADMIN', isPersonal: false,
      organizationId: 'school-1', membershipId: 'member-1',
    };
    for (const personalOnly of PERSONAL_ONLY_VISION_PAGES) {
      assert.ok(!institutionAdmin.includes(personalOnly), personalOnly);
      assert.ok(studentPersonalIds.includes(personalOnly), personalOnly);
      assert.equal(isRouteAllowedForContext(personalOnly, organization, 'ORG_ADMIN'), false, personalOnly);
      assert.equal(isRouteAllowedForContext(personalOnly, { type: 'PERSONAL', role: 'USER', isPersonal: true }, 'GUEST'), true, personalOnly);
    }
    assert.equal(isRouteAllowedForContext('user-profile', organization, 'ORG_ADMIN'), true,
      'shared account/profile modal remains available from institutions');
    assert.equal(isRouteAllowedForContext('game-center', organization, 'ORG_ADMIN'), true,
      'planned public game-center discovery remains accessible');

    // An authenticated independent learner may still have the legacy GUEST role.
    const independent = getFeaturesForUser('GUEST', true, false).map((feature) => feature.id);
    assert.ok(independent.includes('personal'));
    assert.ok(independent.includes('catalog'));
    for (const institutionOnly of ['dashboard', 'students', 'library', 'academic', 'global-admin'] as const) {
      assert.ok(!independent.includes(institutionOnly), institutionOnly);
    }

    // Role-specific institutional discovery must match route permissions, not just audience.
    const teacherInstitution = getFeaturesForUser('TEACHER', false, false).map((feature) => feature.id);
    assert.ok(teacherInstitution.includes('university-programs'));
    assert.ok(teacherInstitution.includes('institution-timetables'));
    assert.ok(!teacherInstitution.includes('institution-operations'));
    assert.ok(!teacherInstitution.includes('integrations'));
    const orgAdmin = getFeaturesForUser('ORG_ADMIN', false, false).map((feature) => feature.id);
    assert.ok(orgAdmin.includes('institution-operations'));
    assert.ok(orgAdmin.includes('integrations'));

    // 2. Super admin: sees all features
    const superAdmin = getFeaturesForUser('SUPER_ADMIN', false, true);
    assert.equal(superAdmin.length, FEATURE_REGISTRY.length);
  });
  it('keeps the registry aligned to the route guards and treats nonfunctional previews as planned', () => {
    const planned = [
      'parent-portal', 'smart-tutor', 'content-studio', 'institutions',
      'global-curricula', 'subscriptions', 'achievements', 'help-center',
      'service-status', 'global-admin',
    ];
    for (const id of planned) {
      const feature = FEATURE_REGISTRY.find((f) => f.id === id);
      assert.equal(feature?.status, 'PLANNED', id);
    }
    for (const feature of FEATURE_REGISTRY) {
      assert.equal(feature.audience === 'PUBLIC', PUBLIC_PAGES.has(feature.id) && feature.id !== 'personal', feature.id);
      if (feature.id === 'personal') assert.equal(feature.audience, 'PERSONAL', 'account data requires sign-in');
      if (INSTITUTIONAL_PAGES.has(feature.id)) {
        assert.equal(feature.audience, 'INSTITUTIONAL', feature.id);
      }
      for (const dependency of feature.dependencies) {
        assert.ok(FEATURE_REGISTRY.some((f) => f.id === dependency), `${feature.id} depends on unknown ${dependency}`);
      }
    }
  });

  it('does not confuse the existing institution library and parent dashboard with planned public services', () => {
    const library = FEATURE_REGISTRY.find((f) => f.id === 'library');
    const catalog = FEATURE_REGISTRY.find((f) => f.id === 'catalog');
    const parentPortal = FEATURE_REGISTRY.find((f) => f.id === 'parent-portal');
    const institutions = FEATURE_REGISTRY.find((f) => f.id === 'institutions');
    assert.equal(library?.status, 'LIVE');
    assert.equal(library?.audience, 'INSTITUTIONAL');
    assert.match(library?.label.ar || '', /المؤسسية/);
    assert.equal(catalog?.audience, 'PUBLIC');
    assert.equal(parentPortal?.status, 'PLANNED');
    assert.match(parentPortal?.summary.ar || '', /لوحة متابعة/);
    assert.equal(institutions?.status, 'PLANNED');
    assert.doesNotMatch(institutions?.summary.en || '', /accredited/i);
  });

  it('exposes the additional global vision as planned routes with scoped access only', () => {
    const expected = new Map<PlatformPage, string>([
      ['university-programs', 'INSTITUTIONAL'],
      ['institution-timetables', 'INSTITUTIONAL'],
      ['institution-operations', 'INSTITUTIONAL'],
      ['integrations', 'INSTITUTIONAL'],
      ['lifelong-learning', 'PERSONAL'],
      ['family-safety', 'PERSONAL'],
      ['learning-analytics', 'PERSONAL'],
      ['offline-learning', 'PERSONAL'],
    ]);
    const personal: ActiveContext = { type: 'PERSONAL', role: 'USER', isPersonal: true };
    const institutional: ActiveContext = { type: 'ORGANIZATION', role: 'ORG_ADMIN', organizationId: 'org-1', membershipId: 'member-1', isPersonal: false };
    for (const [id, audience] of expected) {
      const feature = FEATURE_REGISTRY.find((item) => item.id === id);
      assert.ok(feature, id);
      assert.equal(feature.status, 'PLANNED', id);
      assert.equal(feature.audience, audience, id);
      assert.equal(isRouteAllowedForContext(id, null, 'GUEST'), false, id);
      assert.equal(isRouteAllowedForContext(id, personal, 'GUEST'), audience === 'PERSONAL', id);
      assert.equal(isRouteAllowedForContext(id, institutional, 'ORG_ADMIN'), audience === 'INSTITUTIONAL', id);
    }
  });

  it('never grants guest users access to personal or institutional pages', () => {
    assert.equal(PUBLIC_PAGES.has('service-directory'), true);
    assert.equal(PUBLIC_PAGES.has('roadmap'), true);
    assert.equal(isRouteAllowedForContext('roadmap', null), true);
    for (const id of ['course-detail', 'quiz-author', 'quiz-review', 'quiz-attempt', 'catalog-item']) {
      assert.equal(FEATURE_REGISTRY.find((f) => f.id === id)?.requiresId, true);
    }
    assert.equal(FEATURE_REGISTRY.find((f) => f.id === 'lessons')?.status, 'LIVE');
    assert.equal(isRouteAllowedForContext('service-directory', null), true);
    assert.equal(isRouteAllowedForContext('skills-portfolio', null), false);
    assert.equal(isRouteAllowedForContext('students', null), false);
    assert.equal(isRouteAllowedForContext('global-admin', null, 'GUEST'), false);
    assert.equal(isRouteAllowedForContext('global-admin', { type: 'ORGANIZATION', organizationId: 'org-1', role: 'SUPER_ADMIN', isPersonal: false }, 'SUPER_ADMIN', 'USER'), false);
    assert.equal(isRouteAllowedForContext('global-admin', { type: 'PERSONAL', role: 'USER', isPersonal: true }, 'GUEST', 'SUPER_ADMIN'), true);
  });

});
