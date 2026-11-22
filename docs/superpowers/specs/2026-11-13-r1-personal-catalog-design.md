# R1 first delivery: personal public-content reader

Baseline: `b410f10293c8233efdc99deaffedcf449cd4e823`. Branch: `release/r1-launch-readiness-20261113`.

The owner delegated technical sequencing and content selection to the engineering lead, requesting progress toward the first global release rather than another general repair/refactoring cycle. Technical decisions below are the implementer's choices under that delegation, not approval of paid services, Production publication or a public launch date.

## Outcome

A signed-in person without an institution can discover and read text already approved for the public catalog from the existing personal space. They can search, choose Arabic/English/all content, paginate and open a text with its attribution and license. Empty, failed, withdrawn and loading states are honest. No school membership or fake school is needed.

## Choice and constraints

Reuse #180's `/api/v1/learning/catalog` list/detail APIs and its publication/rights/revocation filters. Rebuilding publication wastes delivered work; exposing institutional library endpoints would change authorization. A narrow catalog reader closes a demonstrated UI gap without a schema or provider change. Preserve institution switching, invitation acceptance and account controls. Add the reader as a separate component, keeping the new data client out of the already large institutional API module.

Public GETs use `credentials: omit` and no tenant/auth headers. Read the list with search/locale/limit/offset, and re-fetch the detail each time an item is opened. Never render HTML from content; render escaped text preserving paragraphs and language direction. Do not expose internal metadata/market arrays, interpolate errors, interpret assets, embed URLs or claim course completion/progress.

Every list/detail effect has an AbortController plus cleanup guard. Clear old content when changing language/filter/selection; stale responses cannot replace current results. Refreshing a selected detail that becomes withdrawn must clear its body and show a safe unavailable message. Failed list requests are errors, not empty results. Navigation and retries remain keyboard accessible with semantic headings/status/alerts and ar/en copy. Interface language follows the existing LanguageProvider; content language is independently selectable.

## Scope boundary and acceptance

This is the first product slice of R1-P03/P04/P10, not completion of independent learning. Activities, account/version-scoped durable progress and resume follow on a separate slice. Eligibility, licensed real content, institution/browser acceptance, finite durable audit actions, notification acceptance, restore evidence and launch policy remain in the release ledger. No automatic draft publishing, invented rights review, paid model call, new migration or deployment.

Acceptance: client query encoding/identifier safety/error handling; genuine list→detail behavior; ar/en and RTL/LTR; empty/error/retry; pagination/search; late responses on selection/language/unmount; revocation on detail refresh; escaped text/attribution; institution controls preserved. Use existing publication API tests to retain server-boundary denial and revocation evidence.

## Initial content decision

Prepare an original ar/en micro-lesson, “Turn a learning goal into a daily plan,” as a draft artifact only. Record AI assistance and its unreviewed state. It requires editorial/rights and service-policy acceptance before using the existing publish workflow. Do not label a synthetic test fixture as real released content.
