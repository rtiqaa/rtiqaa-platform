# Public website launch checks (global)

This checklist applies to the public marketing site, not tenant or learner records.

## Optional analytics
Third-party analytics is currently **disabled at the application entry point**,
even when environment variables are supplied. The public website and authenticated
platform share one SPA; a vendor script loaded on the homepage may observe later
client-side navigation to private platform routes. Do not enable analytics until
route isolation and consent requirements have been verified in the actual vendor
integration. The following configuration values are reserved for a future approved
implementation and do not enable tracking today:

- `VITE_WEBSITE_ANALYTICS_DOMAIN=rtiqa.com`
- `VITE_WEBSITE_ANALYTICS_SCRIPT=https://plausible.io/js/script.js`

The hostname must match the current site. No script is loaded on a direct
`/platform` entry. Never place credentials in `VITE_*` variables. Review any
third-party data processing and international transfers before enabling analytics.
The integration remains deliberately inactive pending verified SPA route isolation.

## Performance verification (production build)
1. Build and preview the website, then measure the homepage in Lighthouse mobile
   and desktop profiles with consistent throttling.
2. Record LCP, CLS, INP, TTFB, total transferred bytes and JS bundle sizes.
3. Check at 360px, 390px, 768px and desktop widths; verify both Arabic RTL and
   English LTR; test slow network and reduced-motion preferences.
4. Compare results with the main branch on the same device/profile. Do not claim
   a speed improvement without comparable measurements.

## PWA device verification
- Android Chrome: beforeinstallprompt, accept, dismiss, install, relaunch.
- iOS Safari: Add to Home Screen instructions, install, relaunch.
- Desktop: manual install action without unsolicited floating invitation.
- Confirm no duplicate invitation, no overlap with form fields/dialogs, and
  no prompt after standalone launch.
- Verify the app start URL is /platform and that signed-in data is never cached
  by the service worker.

## Release gates
Run TypeScript, focused website/PWA tests, full build, and a consolidated CI run
once after code review. Review DeepSource. Do not merge, deploy, or migrate
production without owner approval.

## Code-complete handoff (pending verification)
- Homepage messaging includes global institutions and independent learners.
- Public language defaults from the browser (Arabic/English) and preserves explicit choice.
- Mobile install invitation is optional and dismissible across visits; manual install
  remains available. Accepted native installation suppresses repeat invitations.
- PWA opens at `/platform`; authenticated content is not precached by the service worker.
- Demo/contact forms, legal dialogs, and mobile navigation have targeted updates.
- Marketing dialogs load on demand; offscreen section painting is progressively deferred.
- Third-party analytics is **disabled**, including when build-time configuration is set.
- Homepage anchor targets account for the fixed navigation header.

This is a source-code handoff, **not a claim of passing tests or release readiness**.
Before any merge or deployment, run one consolidated verification pass covering
TypeScript, tests, production build, and CI; inspect DeepSource; perform manual
Android/iOS PWA and Arabic/English mobile checks; compare Lighthouse measurements
with main; and verify backend mail configuration without sending production test
messages without approval. Fix any confirmed failures on this branch before merge.

## Global audience and content coverage
- Dedicated bilingual homepage sections now explain independent learning without
  institutional membership and institutional journeys for schools, universities,
  institutes, companies and training organizations.
- Existing interactive platform preview already offers student, educator and
  administrator tabs. It is an illustrative preview, not a functional sandbox;
  do not present it as a live demo of authenticated capabilities.
- Existing FAQ and contact form remain the support entry points. New FAQ answers
  explain supported languages and safe reporting channels.

## Internationalization release strategy
- Arabic and English are the only implemented public-site languages.
- The locale selection honors an explicit saved preference, then browser locale;
  unsupported locales fall back to English. Do not show unsupported languages in
  the selector before complete content, accessibility and form validation reviews.
- Adding a language requires complete navigation, marketing content, form errors,
  legal notices, metadata, fonts and RTL/LTR verification. Country, curriculum,
  time zone and institutional access controls are independent platform concerns.

## International SEO and indexing
- Current marketing content is client-rendered under one public homepage URL.
  Client-side title/description changes do not make separately crawlable
  Arabic/English landing pages or reliable social sharing previews.
- Static Arabic and English overview pages are now included at `/ar/` and
  `/en/` with localized HTML, canonical URLs, reciprocal hreflang links,
  social metadata and sitemap entries. These pages are concise public
  overviews, not full translations of the interactive homepage.
- Explicit Vercel rewrites now route `/ar`, `/ar/`, `/en`, and `/en/`
  to their respective static HTML files ahead of the SPA catch-all. This is
  covered by a source contract test; verify actual HTTP response bodies,
  status codes, and canonical/alternate consistency on preview before indexing.
- Do not advertise additional locale pages or include authenticated platform
  routes in public sitemaps.

## Performance and privacy measurement
- Development-only TTFB, LCP and CLS diagnostics are implemented; they make no
  network requests. They are not production field analytics or proof of speed.
- Measure Lighthouse mobile/desktop and real-device INP, LCP, CLS and transfer
  size after the consolidated build, then compare with current main.
- External analytics remains disabled; if later needed, require explicit
  privacy review and verified separation from authenticated SPA routes.
