# Rtiqa mobile learning shell — UX delivery

**Base:** merged PR #189 on current main at the start of this package.
**Purpose:** turn the long services inventory into a navigable, mobile-first entry without inventing service backends.

- Guest /platform presents catalog-first actions, account entry, six category shortcuts and a search box. Authentication remains optional for the public catalog.
- Signed-in /platform keeps the existing PersonalSpacePage with its learning history, invitation and organization actions inside a lazy account panel. No account requests are mounted until opened; direct account links expand the panel.
- The service directory retains the registry and authorization guard. By default groups are collapsed; search expands every matching group, with individually collapsible results and separate sign-in guidance for protected destinations.
- A service flagged PLANNED or PREVIEW is informational only; its About action expands on-page information without routing a guest through protected institutional paths.
- Mobile bottom navigation uses working URLs: Home, public catalog, the games category (explicitly planned), and the appropriate account/login destination.
- Home and directory have Arabic/English presentation and locale controls. Stored preference restores document language and direction on mount; existing institutional and personal-detail pages are not yet fully translated.
- No new API endpoints, storage, billing, role grants, organization bypasses, or production migrations.
- Browser acceptance still required on real Android for mobile keyboard/safe-area, RTL/LTR, direct links and installed PWA experience.
