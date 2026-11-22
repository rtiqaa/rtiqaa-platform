# Global Rtiqa service vision — truthful shell controls

The owner approved using the complete feature map as a transparent product vision.
This shell **must not** fabricate active services, operational telemetry, prizes, launch dates, or successfully registered requests.

## Implemented in this PR (source only; verify CI and preview separately)

- Planned features show bilingual summaries, existing capability metadata and a clearly labelled, non-interactive concept diagram. This is not a screenshot of running software.
- Public roadmap at `/platform/roadmap` derives its visible groups from FeatureRegistry. Monthly release dates remain **unapproved** and are not invented.
- First-visit/opt-in discovery tour for visitors, individuals and institution members. It can be skipped/reopened and stores only a local dismiss flag.
- Browser network indicator uses online/offline events. It is **not** a sync indicator. The current service worker remains network-only and does **not** support offline data access.
- Interest list uses explicit adult/guardian consent, email and feature id, rate limit and a new durable PostgreSQL table. No email is persisted client-side. Missing schema/database returns an error, never success.
- Interest submissions are accepted only for service IDs currently marked PLANNED in the registry; unknown/live service IDs return invalid input. A contract test detects future registry/allowlist drift.

## Infrastructure and privacy gates (not completed by this PR)

- `092_global_feature_interest.sql` is a **proposed migration file only**. It must be reviewed, approved and tested in a non-production database before any production application.
- No automatic launch email dispatcher is implemented, so the UI must not promise "Notify Me" or immediate delivery.
- Implement verified consent withdrawal, privacy retention/access workflows, operational delivery and abuse mitigation before promoting this from interest-registration to automated launch notifications.
- A guardian must submit their own address for children. No child email or phone is solicited.
- Monthly release scheduling requires owner-approved milestones and explicit status transitions; an available UI is not proof of live service deployment.

## Verification status

- Source review before push is not a substitute for TypeScript, CI, isolated PostgreSQL or a mobile preview acceptance pass.
- No production migration, tenant RBAC alteration, RLS policy removal or live deployment is authorized.
