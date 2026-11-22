import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { GlobalAppHome } from '../src/platform/components/GlobalAppHome.tsx';
import { GlobalServiceDirectory } from '../src/platform/components/GlobalServiceDirectory.tsx';
import { GlobalServiceView } from '../src/platform/components/GlobalServiceView.tsx';
import { MobileLearningTabs } from '../src/platform/components/MobileLearningTabs.tsx';
import { PersonalAccountPanel } from '../src/platform/components/PersonalAccountPanel.tsx';
import { applyDocumentLocale, readPlatformLocale } from '../src/platform/components/usePlatformLocale.ts';
import { FEATURE_CATEGORIES, FEATURE_REGISTRY } from '../src/platform/registry/FeatureRegistry.ts';
import { PUBLIC_PAGES, parsePlatformRoute, shouldRememberIntendedDestination, setIntendedDestination, getIntendedDestination } from '../src/platform/router/platformRouter.ts';

describe('Mobile-first global learning shell', () => {
  it('gives visitors a real catalog, with planned services visibly marked', () => {
    const html = renderToStaticMarkup(React.createElement(GlobalAppHome, { authenticated: false, onExplore: () => undefined }));
    assert.ok(html.includes('href="/platform/catalog"'));
    assert.ok(html.includes('href="/platform?mode=login"'));
    assert.ok(html.includes('href="/platform?mode=register"'));
    assert.ok(html.includes('خدمات قيد التطوير'));
    assert.ok(html.includes('استكشف الدروس المنشورة'));
    assert.ok(!html.includes('استكشف الدروس مجانًا'));
    assert.ok(!html.includes('جولة تعريفية'), 'discovery tour is not a pre-launch product entry step');
  });

  it('keeps global learning discovery separate from the published lesson catalog', () => {
    const source = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
    const start = source.indexOf('const explore =');
    const end = source.indexOf('const withMobileNavigation', start);
    assert.ok(start >= 0 && end > start);
    const route = source.slice(start, end);
    assert.match(route, /navigate\('service-directory'/);
    assert.doesNotMatch(route, /navigate\('catalog'\)/,
      'learning category shortcut must show all current and planned learning services');
  });

  it('shows all global service categories on the public and signed-in home, without granting access', () => {
    for (const authenticated of [false, true]) {
      const html = renderToStaticMarkup(React.createElement(GlobalAppHome, {
        authenticated, onExplore: () => undefined,
      }));
      for (const category of Object.keys(FEATURE_CATEGORIES)) {
        assert.ok(html.includes(`data-feature-category="${category}"`),
          `Missing global category on home: ${category}`);
      }
      assert.ok(html.includes('خدمات قيد التطوير'));
    }
  });

  it('shows the entire global service hierarchy by default, including planned service cards', () => {
    const html = renderToStaticMarkup(React.createElement(GlobalServiceDirectory, {
      onNavigate: () => undefined, canOpen: () => false,
    }));
    const expandedGroups = html.match(/aria-expanded="true"/g) || [];
    const serviceCards = html.match(/<h3 class="font-bold">/g) || [];
    assert.equal(expandedGroups.length, Object.keys(FEATURE_CATEGORIES).length,
      'All categories must open on initial discovery without hiding services');
    assert.equal(serviceCards.length, FEATURE_REGISTRY.length,
      'Planned and restricted services must remain visible as descriptions');
    assert.match(html, /قيد التطوير|In development/);
  });

  it('does not mount prelaunch discovery tours automatically in institution or learner shells', () => {
    const home = readFileSync('src/platform/components/GlobalAppHome.tsx', 'utf8');
    const layout = readFileSync('src/platform/components/PlatformLayout.tsx', 'utf8');
    assert.doesNotMatch(home, /<PlatformDiscoveryTour\b/);
    assert.doesNotMatch(layout, /<PlatformDiscoveryTour\b/);
    assert.match(layout, /<NetworkConnectionStatus \/>/);
    for (const heading of ['Institutional Operations', 'Learning & Curricula', 'Games & Artificial Intelligence', 'Account & Support']) {
      assert.ok(layout.includes(heading), heading);
    }
    assert.doesNotMatch(layout, /&bull; 2026-2027/, 'academic years must come from institution data, never a global default');
    assert.match(layout, /currentRole\[locale\]/, 'role badges must follow the selected language');
    assert.match(layout, /usePlatformLocale\(\)/, 'institution navigation must subscribe to the live locale');
    assert.match(layout, /Organization Administrator/, 'global institution roles must not be restricted to schools');
    assert.match(layout, /Parent Dashboard/, 'English parent navigation must preserve the existing parent journey');
    assert.match(layout, /Children's Grades/, 'parent gradebook must retain its audience in English');
    assert.match(layout, /Children's Attendance/, 'parent attendance must retain its audience in English');
    assert.match(layout, /My Grades/, 'student grades must not be labelled as school administration');
    assert.match(layout, /ROLE_SPECIFIC_ENGLISH_NAV\[item\.id\]\?\.\[organizationRole\]/, 'role-sensitive headings must win over generic English service names');
    assert.match(layout, /user\.globalRole === 'SUPER_ADMIN' \? \[\{ id: 'global-admin'/, 'global administration must not be advertised based on institution role');
    assert.match(layout, /organizationRole === 'SUPER_ADMIN' \? roleLabels\.ORG_ADMIN/, 'tenant super-admin must not be labelled as a platform administrator');
    assert.match(layout, /currentPage === 'global-admin' && user\.globalRole === 'SUPER_ADMIN'/, 'global authority is shown only in its appropriate context');
    assert.doesNotMatch(layout, /document\.documentElement\.lang\.toLowerCase\(\)/, 'locale must not be read only during unrelated renders');
    assert.match(layout, /activeContext\?\.type === 'ORGANIZATION' && organization/, 'only active organization data is presented as institutional identity');
    assert.match(layout, /Institution not selected/, 'a missing institution name must not be invented');
    assert.doesNotMatch(layout, /badge: '5\.1'/, 'library release numbers must not be hardcoded');
    assert.doesNotMatch(layout, /badge: 'نشط'/, 'availability must never be inferred from a fixed nav badge');
    for (const status of ['PLANNED', 'PREVIEW', 'MAINTENANCE', 'LIVE']) {
      assert.ok(layout.includes(`feature?.status === '${status}'`), `missing status-driven nav badge: ${status}`);
    }
  });

  it('distinguishes maintenance outages from access restrictions in service directory cards', () => {
    const directory = readFileSync('src/platform/components/GlobalServiceDirectory.tsx', 'utf8');
    assert.match(directory, /feature\.status === 'MAINTENANCE'/);
    assert.match(directory, /Service temporarily unavailable due to maintenance or an issue/);
  });

  it('derives global home category readiness from actual implemented service status', () => {
    const html = renderToStaticMarkup(React.createElement(GlobalAppHome, { authenticated: false, onExplore: () => undefined }));
    const cardFor = (label: string) => {
      const start = html.indexOf(label);
      assert.ok(start >= 0, label);
      return html.slice(start, html.indexOf('</button>', start));
    };
    assert.match(cardFor('المؤسسات التعليمية'), /خدمات موجودة وأخرى قيد التطوير/);
    assert.match(cardFor('الذكاء الاصطناعي'), /خدمات موجودة وأخرى قيد التطوير/);
    assert.match(cardFor('الألعاب والتحديات'), /خدمات قيد التطوير/);
  });

  it('links signed-in learners to their existing personal progress and membership tools', () => {
    const html = renderToStaticMarkup(React.createElement(GlobalAppHome, { authenticated: true, onExplore: () => undefined }));
    assert.ok(html.includes('href="/platform/personal?section=account"'));
    assert.ok(!html.includes('href="/platform?mode=register"'));
  });

  it('offers mobile quick navigation without opening protected personal pages to visitors', () => {
    const guest = renderToStaticMarkup(React.createElement(MobileLearningTabs, { authenticated: false, currentPage: 'catalog' }));
    const learner = renderToStaticMarkup(React.createElement(MobileLearningTabs, { authenticated: true, currentPage: 'personal', section: 'account' }));
    assert.ok(guest.includes('href="/platform/catalog"'));
    assert.ok(guest.includes('href="/platform?mode=login"'));
    assert.ok(guest.includes('category=GAMES'));
    assert.ok(learner.includes('href="/platform/personal?section=account"'));
    assert.ok(learner.includes('aria-current="page"'));
  });

  it('renders the eight global vision services as truthful bilingual informational pages', () => {
    const plannedIds = [
      'university-programs', 'institution-timetables', 'institution-operations', 'integrations',
      'lifelong-learning', 'family-safety', 'learning-analytics', 'offline-learning',
    ] as const;
    for (const id of plannedIds) {
      const feature = FEATURE_REGISTRY.find((item) => item.id === id);
      assert.ok(feature, id);
      assert.equal(feature.status, 'PLANNED', id);
      for (const locale of ['ar', 'en'] as const) {
        const html = renderToStaticMarkup(React.createElement(GlobalServiceView, {
          page: id, lang: locale, onNavigate: () => undefined,
        }));
        assert.ok(html.includes(feature.label[locale].replaceAll('&', '&amp;')), `${id} missing ${locale} heading`);
        assert.ok(html.includes(`lang="${locale}"`), `${id} missing ${locale} document language`);
        assert.ok(html.includes(`dir="${locale === 'ar' ? 'rtl' : 'ltr'}"`), `${id} has incorrect direction`);
        assert.ok(html.includes(locale === 'ar' ? 'قيد التطوير' : 'Planned — information only'));
        assert.ok(html.includes(locale === 'ar'
          ? 'هذه الصفحة تعرض تعريف الخدمة فقط'
          : 'This page describes the service only'));
      }
    }
  });

  it('keeps authorized personal previews out of the institution layout and avoids nested mobile tabs', () => {
    const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
    const personalPreview = app.indexOf("informationalFeature.audience !== 'INSTITUTIONAL' && isAllowed(currentPage)");
    const tenantGuard = app.indexOf("if (!isAllowed(currentPage))", personalPreview);
    assert.ok(personalPreview > 0 && tenantGuard > personalPreview, 'personal previews must be dispatched before institution rendering');
    assert.match(app.slice(personalPreview, tenantGuard), /withMobileNavigation\(<GlobalServiceView/);
    assert.match(app, /if \(informationalFeature\) return <GlobalServiceView/);
    assert.doesNotMatch(app, /if \(informationalFeature\) return withMobileNavigation/);
  });

  it('keeps public service information and discovery outside institutional navigation for signed-in users', () => {
    const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
    const publicRoute = app.indexOf("if (PUBLIC_PAGES.has(currentPage))");
    const accountGate = app.indexOf("if (!isAuthenticated || !user) {", publicRoute);
    const institutionLayout = app.indexOf("if (!isAllowed(currentPage))", accountGate);
    assert.ok(publicRoute > 0 && accountGate > publicRoute && institutionLayout > accountGate);
    assert.match(app.slice(publicRoute, accountGate), /withMobileNavigation\(<GlobalServiceView/);
    assert.match(app, /if \(currentPage === 'service-directory'\) \{/);
    assert.match(app, /canOpen=\{isAuthenticated && user \? isAllowed/);
  });

  it('focuses the requested category and describes planned features without fake actions', () => {
    const html = renderToStaticMarkup(React.createElement(GlobalServiceDirectory, {
      onNavigate: () => undefined, canOpen: (page) => PUBLIC_PAGES.has(page), initialCategory: 'GAMES',
    }));
    assert.ok(html.includes('مركز الألعاب التعليمية'));
    assert.ok(!html.includes('المكتبة الرقمية المؤسسية'));
    assert.ok(html.includes('التعرف على الخدمة'));
    assert.ok(!html.includes('يتطلب صلاحية مناسبة'));
    assert.equal(FEATURE_REGISTRY.find((feature) => feature.id === 'game-center')?.status, 'PLANNED');
  });

  it('opens a permitted parent module rather than a contextual detail without an id', () => {
    const catalogDetail = renderToStaticMarkup(React.createElement(GlobalServiceDirectory, {
      onNavigate: () => undefined, canOpen: (page) => PUBLIC_PAGES.has(page),
      initialQuery: 'تفاصيل المحتوى العام',
    }));
    assert.ok(catalogDetail.includes('تفاصيل المحتوى العام'));
    assert.ok(catalogDetail.includes('فتح القسم المرتبط'));
    const restricted = renderToStaticMarkup(React.createElement(GlobalServiceDirectory, {
      onNavigate: () => undefined, canOpen: () => false,
      initialQuery: 'محرر الاختبارات',
    }));
    assert.ok(restricted.includes('محرر الاختبارات'));
    assert.ok(!restricted.includes('فتح القسم المرتبط'));
  });

  it('filters directory descriptions using a visitor search query', () => {
    const html = renderToStaticMarkup(React.createElement(GlobalServiceDirectory, {
      onNavigate: () => undefined, canOpen: (page) => PUBLIC_PAGES.has(page), initialQuery: 'الاشتراكات',
    }));
    assert.ok(html.includes('الخطط والباقات والترقيات'));
    assert.ok(!html.includes('مركز الألعاب التعليمية'));
  });

  it('keeps personal learning history and invitations available behind account details', () => {
    const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
    const personal = readFileSync('src/platform/pages/PersonalSpacePage.tsx', 'utf8');
    assert.ok(app.includes("<PersonalAccountPanel expandFromLink={query.section === 'account' || currentPage === 'user-profile'}>"));
    assert.ok(app.includes('GlobalAppHome authenticated onExplore={explore}'));
    assert.ok(personal.includes('learningHistory.map(progress =>'));
    assert.ok(personal.includes('pendingInvitations.map(invitation =>'));
  });
  it('keeps direct personal profile URLs inside the learner account shell', () => {
    const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
    assert.match(app, /currentPage === 'user-profile' && activeContext\?\.type === 'PERSONAL'/);
    assert.match(app, /expandFromLink=\{query\.section === 'account' \|\| currentPage === 'user-profile'\}/);
    const personalProfile = app.indexOf("currentPage === 'user-profile' && activeContext?.type === 'PERSONAL'");
    const institutionGuard = app.indexOf("if (!isAllowed(currentPage))", personalProfile);
    assert.ok(personalProfile >= 0 && institutionGuard > personalProfile);
  });

  it('does not mount personal data-fetching content while account panel is closed', () => {
    const hidden = renderToStaticMarkup(React.createElement(PersonalAccountPanel, {
      expandFromLink: false,
    }, React.createElement('div', { id: 'personal-data' }, 'Sensitive account panel')));
    const open = renderToStaticMarkup(React.createElement(PersonalAccountPanel, {
      expandFromLink: true,
    }, React.createElement('div', { id: 'personal-data' }, 'Sensitive account panel')));
    assert.ok(!hidden.includes('Sensitive account panel'));
    assert.ok(open.includes('Sensitive account panel'));
  });

  it('expands every matching group instead of hiding all but the first search result', () => {
    const query = 'التعليم';
    const matches = FEATURE_REGISTRY.filter((feature) =>
      [feature.label.ar, feature.label.en, feature.summary.ar, feature.summary.en].some((value) => value.includes(query)));
    const groups = new Set(matches.map((feature) => feature.category));
    assert.ok(groups.size >= 2, 'fixture must match at least two service categories');
    const html = renderToStaticMarkup(React.createElement(GlobalServiceDirectory, {
      onNavigate: () => undefined, canOpen: () => false, initialQuery: query,
    }));
    for (const feature of matches) assert.ok(html.includes(feature.label.ar), `Missing matching service: ${feature.id}`);
  });

  it('does not offer a guest the protected personal-space action in the services directory', () => {
    const html = renderToStaticMarkup(React.createElement(GlobalServiceDirectory, {
      onNavigate: () => undefined,
      canOpen: (page) => PUBLIC_PAGES.has(page) && page !== 'personal' && page !== 'onboarding',
      initialCategory: 'CORE',
    }));
    const personalStart = html.indexOf('المساحة الشخصية للمتعلم');
    assert.ok(personalStart >= 0, 'personal service must be visible in the category');
    const personalCard = html.slice(personalStart, html.indexOf('</article>', personalStart));
    assert.ok(personalCard.includes('يتطلب تسجيل الدخول'));
    assert.ok(!personalCard.includes('فتح الخدمة'));
  });

  it('keeps public discovery out of the post-login redirect queue', () => {
    const shouldRemember = (path: string) => {
      const url = new URL(path, 'https://rtiqa.invalid');
      const route = parsePlatformRoute({ pathname: url.pathname, search: url.search, hash: '' });
      return shouldRememberIntendedDestination(route, url.pathname);
    };
    for (const path of ['/platform', '/platform?mode=login', '/platform/catalog',
      '/platform/service-directory?category=GAMES', '/platform/roadmap', '/platform/global-curricula']) {
      assert.equal(shouldRemember(path), false, path);
    }
    for (const path of ['/platform/personal?section=account', '/platform/onboarding?mode=join',
      '/platform/settings', '/platform/global-admin']) {
      assert.equal(shouldRemember(path), true, path);
    }
    for (const path of ['/platform/setup-account', '/platform/reset-password']) {
      assert.equal(shouldRemember(path), false, path);
    }
  });

  it('keeps fixed mobile navigation and discovery guidance above device safe areas', () => {
    const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
    const tabs = readFileSync('src/platform/components/MobileLearningTabs.tsx', 'utf8');
    const tour = readFileSync('src/platform/components/PlatformDiscoveryTour.tsx', 'utf8');
    assert.ok(app.includes('pb-[calc(5rem_+_env(safe-area-inset-bottom))]'));
    assert.ok(tabs.includes('env(safe-area-inset-bottom)'));
    assert.ok(tour.includes('bottom-[calc(6rem_+_env(safe-area-inset-bottom))]'));
    assert.ok(tour.includes('max-h-[calc(100dvh_-_8rem_-_env(safe-area-inset-bottom))]'));
    assert.ok(tour.includes('overflow-y-auto'));
  });

  it('rejects stale public redirects but keeps protected deep links', () => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    } });
    try {
      const key = 'rtiqa_intended_path';
      values.set(key, '/platform/service-directory?category=GAMES');
      assert.equal(getIntendedDestination(), null);
      assert.equal(values.has(key), false);
      setIntendedDestination('/platform/roadmap');
      assert.equal(getIntendedDestination(), null);
      for (const path of ['/platform/personal?section=account', '/platform/settings']) {
        setIntendedDestination(path);
        assert.equal(getIntendedDestination(), path);
      }
      setIntendedDestination('/platform/catalog');
      assert.equal(getIntendedDestination(), '/platform/settings', 'ordinary public discovery must not overwrite private redirects');
      const lessonPath = '/platform/catalog-item/lesson-v1';
      const lessonRoute = parsePlatformRoute({ pathname: lessonPath, search: '', hash: '' });
      assert.equal(shouldRememberIntendedDestination(lessonRoute, lessonPath), false, 'passive public browsing is never remembered');
      setIntendedDestination(lessonPath);
      assert.equal(getIntendedDestination(), lessonPath, 'explicit return to a selected lesson is preserved');
      setIntendedDestination('/platform/catalog-item');
      assert.equal(getIntendedDestination(), lessonPath, 'a missing content id cannot replace the saved lesson');
      setIntendedDestination('/platform/not-a-real-page');
      assert.equal(getIntendedDestination(), lessonPath, 'unknown platform slugs cannot become dashboard redirects');
      for (const deepLink of [
        '/#/platform/settings?section=users',
        '/platform#/platform/settings?section=users',
        '/app#app/settings?section=users',
      ]) {
        setIntendedDestination(deepLink);
        assert.equal(getIntendedDestination(), deepLink,
          'protected legacy hash pages must survive login without losing query details');
      }
      setIntendedDestination(lessonPath);
      assert.equal(getIntendedDestination(), lessonPath);
      setIntendedDestination('/#/platform/not-a-real-page');
      assert.equal(getIntendedDestination(), lessonPath, 'unknown hash-route slugs cannot become dashboard redirects');
      setIntendedDestination('/outside#/platform/settings');
      assert.equal(getIntendedDestination(), lessonPath, 'unrelated site paths cannot act as platform redirects');
      setIntendedDestination('/#/platform/catalog-item/lesson-hash?source=resume');
      assert.equal(getIntendedDestination(), '/#/platform/catalog-item/lesson-hash?source=resume',
        'valid legacy hash lesson links, including their query, are still restorable');
      setIntendedDestination('/outside#/platform/catalog-item/another-lesson');
      assert.equal(getIntendedDestination(), '/#/platform/catalog-item/lesson-hash?source=resume',
        'foreign website paths cannot masquerade as legacy platform deep links');
      values.set(key, '/platform/nonexistent');
      assert.equal(getIntendedDestination(), null, 'old unknown destinations must be cleared');
      assert.equal(values.has(key), false);
    } finally {
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
      if (previousStorage) Object.defineProperty(globalThis, 'sessionStorage', previousStorage);
      else Reflect.deleteProperty(globalThis, 'sessionStorage');
    }
  });

  it('restores document direction for a saved language without modifying authorization', () => {
    const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    try {
      const element = { lang: 'ar', dir: 'rtl' };
      Object.defineProperty(globalThis, 'document', {
        configurable: true, value: { documentElement: element },
      });
      Object.defineProperty(globalThis, 'window', {
        configurable: true, value: { localStorage: { getItem: () => 'en' } },
      });
      const saved = readPlatformLocale();
      assert.equal(saved, 'en');
      applyDocumentLocale(saved);
      assert.deepEqual(element, { lang: 'en', dir: 'ltr' });
      applyDocumentLocale('ar');
      assert.deepEqual(element, { lang: 'ar', dir: 'rtl' });
    } finally {
      if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
      else Reflect.deleteProperty(globalThis, 'document');
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

});
