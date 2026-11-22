import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePlatformRoute, shouldRememberIntendedDestination } from '../src/platform/router/platformRouter.ts';

it('PWA starts in the education platform with global positioning', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  assert.equal(manifest.start_url, '/platform');
  assert.equal(manifest.scope, '/platform');
  assert.equal(manifest.display, 'standalone');
  assert.match(manifest.description, /global/i);
  assert.ok(manifest.icons.some((icon: { src: string }) => icon.src === '/favicon.svg'));
});

it('PWA service worker never caches authenticated or tenant data', () => {
  const worker = readFileSync('public/sw.js', 'utf8');
  assert.doesNotMatch(worker, /caches\.open|cache\.put|addAll\(/);
  assert.doesNotMatch(worker, /fetch.*respondWith/);
});

it('provides real PNG install icons at 192px and 512px', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  for (const size of [192, 512]) {
    const icon = manifest.icons.find((entry: { sizes: string; type: string }) =>
      entry.sizes === `${size}x${size}` && entry.type === 'image/png');
    assert.ok(icon, `Missing ${size}px PNG install icon`);
    const image = readFileSync(`public${icon.src}`);
    assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(image.readUInt32BE(16), size);
    assert.equal(image.readUInt32BE(20), size);
  }
});

it('PWA install action remains available after dismissal on the homepage', () => {
  const ui = readFileSync('src/components/InstallRtiqa.tsx', 'utf8');
  assert.match(ui, /beforeinstallprompt/);
  assert.match(ui, /appinstalled/);
  assert.match(ui, /setDismissed\(true\)/);
  assert.match(ui, /localStorage\.getItem\('rtiqa-install-dismissed'\)/);
  assert.match(ui, /localStorage\.setItem\('rtiqa-install-dismissed', '1'\)/);
  assert.match(ui, /sessionStorage\.setItem\('rtiqa-install-dismissed', '1'\)/);
  assert.match(ui, /onClick=\{install\}/);
  assert.match(ui, /choice\.outcome === 'dismissed'/);
  assert.match(ui, /setNoticeSeen\(true\);\s*rememberDismissed\(\);/);
  assert.match(ui, /setInstalled\(true\)/);
  assert.match(ui, /setTimeout\(\(\) => \{ setShowNotice\(true\); setNoticeSeen\(true\); \}, 5000\)/);
  assert.match(ui, /noticeSeen \|\| manualInstallVisible \|\| !isMobile/);
  assert.match(ui, /data-rtiqa-manual-install/);
  assert.match(ui, /IntersectionObserver/);
  assert.match(ui, /showNotice && !installed && !dismissed && !manualInstallVisible/);
  assert.match(ui, /if \(entry\.isIntersecting\) setShowNotice\(false\)/);
  assert.match(ui, /!isMobile/);
  assert.match(ui, /!visiblePage \|\| noticeBlocked/);
  assert.match(ui, /visibilitychange/);
  assert.match(ui, /document\.body\) observer\?\.observe/);
  assert.match(ui, /noticeBlocked && visiblePage/);
  assert.match(ui, /prefers-reduced-motion/);
  assert.match(ui, /window\.matchMedia\?\.\('\(display-mode: standalone\)'\)/);
  assert.match(ui, /window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)/);
  assert.match(ui, /!noticeBlocked && visiblePage && !reducedMotion && isMobile/);
  assert.match(ui, /document\.querySelector\('\[role="dialog"\]\[aria-modal="true"\]'\)/);
  assert.match(ui, /document\.activeElement\?\.matches/);
  assert.match(ui, /MutationObserver/);
  assert.match(ui, /copy\.openApp/);
  assert.match(ui, /onClick=\{dismissInvitation\}/);
  assert.doesNotMatch(ui, /fixed inset-0/);
  const nav = readFileSync('src/components/layout/Navbar.tsx', 'utf8');
  const hero = readFileSync('src/components/sections/Hero.tsx', 'utf8');
  assert.match(hero, /<InstallRtiqa language=\{language\} \/>/);
  assert.doesNotMatch(nav, /<InstallRtiqa/);
  assert.match(nav, /className=\{mobileMenuOpen \? "" : "hidden"\}/);
  assert.match(nav, /aria-hidden=\{!mobileMenuOpen\}/);
  assert.match(nav, /aria-controls="rtiqa-mobile-navigation"/);
  assert.doesNotMatch(nav, /\{mobileMenuOpen && \(/);
  assert.match(nav, /className="flex lg:hidden items-center gap-2"/);
  assert.match(nav, /className="hidden lg:flex items-center gap-2\.5"/);
  const app = readFileSync('src/App.tsx', 'utf8');
  assert.doesNotMatch(app, /<WebsiteInstallRtiqa|<InstallRtiqa/);
});


it('homepage offers independent learning and keeps institutional demo separate', () => {
  const hero = readFileSync('src/components/sections/Hero.tsx', 'utf8');
  const independent = readFileSync('src/components/sections/IndependentLearnersSection.tsx', 'utf8');
  assert.match(hero, /href="#individual-learning"/);
  assert.match(hero, /التعلم المستقل/);
  assert.match(hero, /Independent Learning/);
  assert.match(hero, /للمؤسسات: طلب عرض توضيحي/);
  assert.match(hero, /For institutions: Request a Demo/);
  assert.match(independent, /id="individual-learning"/);
  assert.match(independent, /scroll-mt-24 md:scroll-mt-32/);
  assert.match(independent, /href="\/platform"/);
  assert.match(independent, /href="\/platform\/catalog"/);
  assert.match(independent, /href="\/platform\?mode=register"/);
  const login = readFileSync('src/platform/pages/PlatformLoginPage.tsx', 'utf8');
  assert.match(login, /get\('mode'\) === 'register'/);
  assert.match(login, /\? 'REGISTER' : 'PASSWORD'/);
  assert.doesNotMatch(hero, /href="\/platform\/register"/);
});

it('public learning catalog is accessible before login while institutional routes remain protected', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  const catalogPosition = app.indexOf("if (currentPage === 'catalog') return withMobileNavigation(<PublicCatalogPage />)");
  const detailPosition = app.indexOf("if (currentPage === 'catalog-item') return withMobileNavigation(<PublicCatalogItemPage");
  const loginPosition = app.indexOf("if (!isAuthenticated || !user) {", detailPosition);
  assert.ok(catalogPosition > 0 && detailPosition > catalogPosition && loginPosition > detailPosition);
  assert.match(app.slice(loginPosition), /return <PlatformLoginPage onBackToMarketing/);
  assert.match(app.slice(detailPosition, loginPosition), /PUBLIC_PAGES\.has\(currentPage\)/,
    'global public service information stays outside the auth and institutional shell');
  assert.match(app, /shouldRememberIntendedDestination\(route, window\.location\.pathname\)/);
  assert.match(app, /if \(!isAllowed\(parsed\.page\)\)/, 'saved deep links must respect current context');
  assert.match(app, /INSTITUTIONAL_PAGES\.has\(parsed\.page\)/, 'institutional links must select a membership first');
  assert.match(app, /autoSelectedMembership\.current = preferred\.id/, 'duplicate switches must be suppressed');
  assert.match(app, /if \(getIntendedDestination\(\)\) return/, 'generic membership switching must defer to a pending deep link');
  assert.match(app, /chooseMembershipForPage\(user\.memberships, parsed\.page\)/, 'role-eligible membership must be chosen for each deep link');
  assert.match(app, /chooseMembershipForPage\(user\.memberships, 'dashboard'\)/, 'automatic dashboard selection uses the same membership eligibility policy');
  assert.match(app, /if \(!isAuthenticated \|\| activeContext\?\.type === 'ORGANIZATION'\)/,
    'completed membership switches must release the in-flight marker');
  assert.match(app, /clearIntendedDestination\(\);\n      navigate\('personal'/, 'denied links must return to an accessible space');
  for (const path of ['/platform/catalog', '/platform/catalog-item/lesson-1', '/platform/service-directory', '/platform/roadmap']) {
    const route = parsePlatformRoute({ pathname: path, search: '', hash: '' });
    assert.equal(shouldRememberIntendedDestination(route, path), false, path);
  }
  for (const path of ['/platform/dashboard', '/platform/personal']) {
    const route = parsePlatformRoute({ pathname: path, search: '', hash: '' });
    assert.equal(shouldRememberIntendedDestination(route, path), true, path);
  }

  const server = readFileSync('server/platform/index.ts', 'utf8');
  assert.match(server, /platformApiRouter\.use\('\/learning', \(req, res, next\) =>/);
  assert.match(server, /private, no-store/);
  const routes = readFileSync('server/platform/routes/catalogRoutes.ts', 'utf8');
  assert.match(routes, /catalogRouter\.get\('\/catalog', async/);
  assert.match(routes, /catalogRouter\.get\('\/catalog\/:id', async/);
  assert.match(routes, /catalogRouter\.post\('\/content\/items', requireAuth/);
});

it('personal learning progress is authenticated, account-owned, and only writable for published content', () => {
  const routes = readFileSync('server/platform/routes/catalogRoutes.ts', 'utf8');
  const store = readFileSync('server/platform/content/personalLearningProgress.ts', 'utf8');
  const migration = readFileSync('src/db/migrations/090_personal_learning_progress.sql', 'utf8');
  assert.match(routes, /catalogRouter\.get\('\/me\/progress', requireAuth/);
  assert.match(routes, /catalogRouter\.get\('\/me\/progress\/:versionId', requireAuth/);
  assert.match(routes, /catalogRouter\.put\('\/me\/progress\/:versionId', requireAuth/);
  assert.match(routes, /personalLearningProgressStore\.save\(user\.id, item\.id, status\)/);
  assert.match(routes, /getPublicCatalogItemById\(req\.params\.versionId\)/);
  assert.match(store, /WHERE account_id = \$1 AND content_version_id = \$2/);
  assert.match(migration, /PRIMARY KEY \(account_id, content_version_id\)/);
  assert.match(migration, /REFERENCES published_content_versions\(id\)/);
  const personal = readFileSync('src/platform/pages/PersonalSpacePage.tsx', 'utf8');
  assert.match(personal, /learningHistory\.map\(progress =>/);
  assert.match(personal, /navigate\('catalog-item', \{ id: progress\.contentVersionId \}\)/);
});

it('installed PWA opens the learner entry experience rather than forcing authentication', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as { start_url: string; scope: string; display: string };
  assert.equal(manifest.start_url, '/platform');
  assert.equal(manifest.scope, '/platform');
  assert.equal(manifest.display, 'standalone');

  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  assert.match(app, /const isPlatformEntry =/);
  assert.match(app, /const explicitAuthMode = query\.mode === 'login' \|\| query\.mode === 'register'/);
  assert.match(app, /if \(isPlatformEntry && \(!explicitAuthMode \|\| isAuthenticated\)\)/);
  const home = readFileSync('src/platform/components/GlobalAppHome.tsx', 'utf8');
  assert.match(app, /<GlobalAppHome authenticated=\{false\}/);
  assert.match(home, /استكشف الدروس المنشورة/);
  assert.doesNotMatch(home, /استكشف الدروس مجانًا/);
  assert.match(home, /href="\/platform\?mode=register"/);
  assert.match(home, /href="\/platform\?mode=login"/);
  const catalogItem = readFileSync('src/platform/pages/PublicCatalogItemPage.tsx', 'utf8');
  assert.doesNotMatch(catalogItem, /إنشاء حساب مجاني/);
  assert.match(app, /return renderPersonalHome\(\)/);
  assert.match(app, /<PersonalSpacePage onCreateOrganization/);
  assert.match(app, /!isAuthenticated \|\| !user/);
  assert.match(app, /currentPage === 'catalog'/);
});

it('direct personal profile pages open the existing learner account panel', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  assert.match(app, /currentPage === 'user-profile' && activeContext\?\.type === 'PERSONAL'/);
  assert.match(app, /expandFromLink=\{query\.section === 'account' \|\| currentPage === 'user-profile'\}/);
});

it('planned personal services render in the global shell without institutional chrome', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  assert.match(app, /informationalFeature\.audience !== 'INSTITUTIONAL' && isAllowed\(currentPage\)/);
  assert.match(app, /if \(informationalFeature\) return <GlobalServiceView/);
});

it('permission-denied personal sessions keep global navigation instead of tenant layout', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  assert.match(app, /activeContext\?\.type !== 'ORGANIZATION'\) return withMobileNavigation\(deniedContent\)/);
  assert.match(app, /activeContext\?\.type === 'PERSONAL' \? navigate\('personal'/);
});

it('contextual LIVE routes without IDs display a safe parent-module prompt, not empty record editors', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  assert.match(app, /getMissingDetailParent\(currentPage, detailId\)/);
  assert.match(app, /currentPage === 'catalog-item' && missingDetailParent/);
  assert.match(app, /if \(missingDetailParent\) \{/);
  assert.match(app, /isAllowed\(missingDetailParent\)/);
  assert.match(app, /renderMissingDetail\(parent\)/);
});

it('unknown platform URLs render a safe not-found page instead of an institutional dashboard', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  const router = readFileSync('src/platform/router/platformRouter.ts', 'utf8');
  assert.match(router, /invalidPage\?: string/);
  assert.match(app, /if \(invalidPage\) \{/);
  assert.match(app, /role="alert"/);
  assert.match(app, /navigate\('service-directory', undefined, \{ replace: true \}\)/);
  assert.match(app, /if \(isLoading \|\| invalidPage \|\| !isAuthenticated/);
  assert.ok(app.includes("&& !/^#\\/?(?:platform|app)"), 'entry guard must honor both legacy hash forms');
  assert.ok(app.includes("if (!isRootEntry || /^#\\/?(?:platform|app)"), 'root context switch must preserve legacy deep links');
});

it('intended post-auth destination accepts same-origin lesson links but rejects unsafe or password routes', () => {
  const router = readFileSync('src/platform/router/platformRouter.ts', 'utf8');
  assert.match(router, /function isSafeIntendedDestination/);
  assert.match(router, /url\.origin !== 'https:\/\/rtiqa\.invalid'/);
  assert.match(router, /isPasswordDestination\(path\)/);
  assert.match(router, /route\.page === 'catalog-item'\) return Boolean\(route\.id\)/);
  assert.match(router, /if \(!isSafeIntendedDestination\(path\)\) return/);
  assert.match(router, /if \(path && !isSafeIntendedDestination\(path\)\)/);
});

it('PWA entry preserves the personal context and distinguishes catalog failure from an empty catalog', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  const catalog = readFileSync('src/platform/pages/PublicCatalogPage.tsx', 'utf8');
  assert.match(app, /const isPlatformEntry =/);
  assert.match(app, /switchToPersonal\(\)\.catch/);
  assert.match(app, /currentPage !== 'dashboard'/);
  assert.match(app, /isPlatformEntry && \(!explicitAuthMode \|\| isAuthenticated\)/);
  assert.match(catalog, /\) : error \? null : items\.length === 0 \?/);
  assert.match(catalog, /إعادة المحاولة/);
  const persistence = readFileSync('server/platform/content/contentPublicationPersistence.ts', 'utf8');
  assert.match(persistence, /v\.title ILIKE \$\$\{paramIndex\}/);
  assert.match(persistence, /v\.summary ILIKE \$\$\{paramIndex\}/);
});

it('keeps exactly one platform root and one exported app after PWA entry integration', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  assert.equal((app.match(/export const AppPlatform:/g) || []).length, 1);
  assert.equal((app.match(/export default AppPlatform;/g) || []).length, 1);
  assert.equal((app.match(/const isPlatformEntry =/g) || []).length, 1);
  assert.ok(app.includes("const isPlatformEntry = typeof window !== 'undefined'"));
});

it('public catalog navigation never forces anonymous learners to the protected personal page', () => {
  const catalog = readFileSync('src/platform/pages/PublicCatalogPage.tsx', 'utf8');
  assert.match(catalog, /if \(isAuthenticated\) navigate\('personal'\)/);
  assert.match(catalog, /window\.location\.assign\('\/platform'\)/);
});

it('catalog database outages are explicit and return 503 rather than an empty list', () => {
  const persistence = readFileSync('server/platform/content/contentPublicationPersistence.ts', 'utf8');
  const routes = readFileSync('server/platform/routes/catalogRoutes.ts', 'utf8');
  assert.match(persistence, /process\.env\.NODE_ENV === 'production'\) throw new Error\('PUBLIC_CATALOG_DATABASE_UNAVAILABLE'\)/);
  assert.match(routes, /PUBLIC_CATALOG_DATABASE_UNAVAILABLE: 503/);
});

it('post-auth navigation parses the full safe intended URL including search and hash', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  assert.match(app, /new URL\(intended, window\.location\.origin\)/);
  assert.match(app, /pathname: destination\.pathname, hash: destination\.hash, search: destination\.search/);
});

it('saved lessons revalidate public rights before appearing in personal history', () => {
  const routes = readFileSync('server/platform/routes/catalogRoutes.ts', 'utf8');
  assert.match(routes, /saved\.slice\(0, 100\)\.map\(async progress =>/);
  assert.match(routes, /getPublicCatalogItemById\(progress\.contentVersionId\)/);
  assert.doesNotMatch(routes, /if \(progress\.title\) return progress/);
});

it('explicit logout clears previous-account destinations before losing the user session', () => {
  const auth = readFileSync('src/platform/context/PlatformAuthContext.tsx', 'utf8');
  const start = auth.indexOf('const logout = async () => {');
  const end = auth.indexOf('const setTenantSlug =', start);
  assert.ok(start >= 0 && end > start, 'logout must have a bounded shared implementation');
  const logoutBody = auth.slice(start, end);
  const clearReturn = logoutBody.indexOf('clearIntendedDestination();');
  const publicEntry = logoutBody.indexOf("navigateToPlatform('catalog', undefined, { replace: true, scroll: false })");
  const clearSession = logoutBody.indexOf('clearAuthState();');
  assert.ok(clearReturn >= 0 && publicEntry > clearReturn && clearSession > publicEntry,
    'private links must be cleared and replaced before authentication is removed');
  assert.match(logoutBody, /finally \{/,
    'even a failed remote logout must remove the local session and saved destination');
  assert.match(logoutBody, /catch \{\s*\/\/ URL\/history APIs can fail/,
    'navigation restrictions must not stop local logout cleanup');
});

it('learner progress state is invalidated when a user signs out or switches accounts', () => {
  const detail = readFileSync('src/platform/pages/PublicCatalogItemPage.tsx', 'utf8');
  assert.match(detail, /progressIdentityRef\.current/);
  assert.match(detail, /progressIdentity === progressIdentityRef\.current/);
  assert.match(detail, /setProgressLoading\(false\);\s*return \(\) => \{ active = false; progressRequestSequence\.current\+\+; \}/);
});

it('anonymous catalog reads do not depend on tenant identity lookup', () => {
  const server = readFileSync('server/platform/index.ts', 'utf8');
  assert.match(server, /req\.method === 'GET'/);
  assert.ok(server.includes(String.raw`\/learning\/catalog`));
  assert.match(server, /return platformAuthMiddleware\(req, res, next\)/);
  const routes = readFileSync('server/platform/routes/catalogRoutes.ts', 'utf8');
  assert.match(routes, /catalogRouter\.get\('\/me\/progress', requireAuth/);
  assert.match(routes, /catalogRouter\.put\('\/me\/progress\/:versionId', requireAuth/);
});

it('progress-save lock and visual state are scoped to the current lesson and learner', () => {
  const detail = readFileSync('src/platform/pages/PublicCatalogItemPage.tsx', 'utf8');
  assert.match(detail, /progressIdentityRef\.current !== nextProgressIdentity/);
  assert.match(detail, /progressSaveInFlight\.current = false/);
  assert.match(detail, /if \(progressIdentity === progressIdentityRef\.current\) \{/);
  assert.match(detail, /setProgressSaving\(false\)/);
});

it('learner history deletion ignores stale responses after an account change', () => {
  const personal = readFileSync('src/platform/pages/PersonalSpacePage.tsx', 'utf8');
  assert.match(personal, /const currentLearnerRef = useRef\(user\?\.id\)/);
  assert.match(personal, /const learnerId = user\.id/);
  assert.match(personal, /currentLearnerRef\.current === learnerId/);
  assert.match(personal, /removalPendingRef\.current/);
  assert.match(personal, /setRemovingProgressId\(null\);\s*\}, \[user\?\.id\]\)/);
});

it('public lesson detail distinguishes withdrawn content from service failures', () => {
  const detail = readFileSync('src/platform/pages/PublicCatalogItemPage.tsx', 'utf8');
  assert.match(detail, /failure\.message === 'CATALOG_ITEM_NOT_FOUND'/);
  assert.match(detail, /هذا المحتوى غير موجود أو لم يعد متاحًا للنشر العام/);
  assert.match(detail, /تعذر الاتصال بخدمة المحتوى حاليًا/);
});

it('personal learning history ignores fetch responses invalidated by deletion', () => {
  const personal = readFileSync('src/platform/pages/PersonalSpacePage.tsx', 'utf8');
  assert.match(personal, /const historyRevisionRef = useRef\(0\)/);
  assert.match(personal, /const revision = \+\+historyRevisionRef\.current/);
  assert.match(personal, /active && revision === historyRevisionRef\.current/);
  assert.match(personal, /removalPendingRef\.current = true;\s*\+\+historyRevisionRef\.current/);
  assert.match(personal, /setLearningRefresh\(value => value \+ 1\)/);
});

it('successful removal refreshes the learner history after invalidating a pending load', () => {
  const personal = readFileSync('src/platform/pages/PersonalSpacePage.tsx', 'utf8');
  assert.match(personal, /await platformApi\.deleteMyLearningProgress\(versionId\);[\s\S]*?setLearningRefresh\(value => value \+ 1\)/);
});

it('publication review refuses a missing parent item instead of treating it as reviewable', () => {
  const routes = readFileSync('server/platform/routes/catalogRoutes.ts', 'utf8');
  assert.match(routes, /const item = await contentPublicationPersistence\.getContentItemById\(version\.contentItemId\);\s*if \(!item\) throw new Error\('CONTENT_ITEM_NOT_FOUND'\);\s*assertReviewEligibility\(item, user, req\.body\?\.verdict\)/);
});

it('publication and revocation commit PostgreSQL before mutating cached entities', () => {
  const persistence = readFileSync('server/platform/content/contentPublicationPersistence.ts', 'utf8');
  const publish = persistence.slice(persistence.indexOf('private async executePublishCommit('), persistence.indexOf('// --- Atomic Publication ---'));
  assert.ok(publish.indexOf('await this.persistPublishOutbox(') < publish.indexOf('ContentPublicationPersistence.applyPublishState('));
  const revoke = persistence.slice(persistence.indexOf('async revokeContentVersionAtomic('), persistence.indexOf('// --- Public Learning Catalog Queries'));
  assert.ok(revoke.indexOf('await ContentPublicationPersistence.executePostgresRevoke(') < revoke.indexOf("version.state = 'REVOKED'"));
});

it('review submission uses a conditional draft-only update before changing memory state', () => {
  const persistence = readFileSync('server/platform/content/contentPublicationPersistence.ts', 'utf8');
  const submission = persistence.slice(persistence.indexOf('async submitForReview('), persistence.indexOf('// --- Content Reviews ---'));
  assert.match(submission, /WHERE id = \$1 AND state = 'DRAFT' RETURNING updated_at/);
  assert.match(submission, /result\.rowCount !== 1\) throw new Error\('CONCURRENT_STATE_CONFLICT'\)/);
  assert.ok(submission.indexOf('await pool.query(') < submission.indexOf("version.state = 'IN_REVIEW'"));
  const routes = readFileSync('server/platform/routes/catalogRoutes.ts', 'utf8');
  assert.match(routes, /CONCURRENT_STATE_CONFLICT: 409/);
});

it('academic year and term current flags reject non-boolean inputs', () => {
  const input = readFileSync('server/platform/routes/academicInput.ts', 'utf8');
  assert.match(input, /value === undefined \|\| typeof value === 'boolean'/);
  assert.match(input, /typeof value === 'boolean' \? value : undefined/);
  for (const route of ['academicYearsRoutes.ts', 'academicTermsRoutes.ts']) {
    const source = readFileSync('server/platform/routes/' + route, 'utf8');
    assert.match(source, /INVALID_IS_CURRENT/);
    assert.doesNotMatch(source, /isCurrent: Boolean\(isCurrent\)/);
    assert.match(source, /isCurrent: isCurrent === true/);
  }
});
