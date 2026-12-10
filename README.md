# Rtiqa (رتقاء) — Education Platform

Rtiqa is a multi-tenant education platform that combines school administration (SIS), learning management (LMS), parent/student/teacher workflows, assessments, attendance, gradebook, digital content, and an AI-assisted education layer.

This repository contains both the public Rtiqa website and the authenticated education platform. The product direction is a global public launch serving independent learners and institutions, including schools, universities, colleges and training organizations. The proposed delivery sequence and release scope are in [`docs/MVP_ROADMAP.md`](docs/MVP_ROADMAP.md), with the complete vision and proposed capabilities in [`docs/global/PRODUCT_VISION.md`](docs/global/PRODUCT_VISION.md). A limited institutional trial is an internal verification gate, not a Yemen-first or single-school public-launch strategy. Broad university, community, games and reward capabilities are design scope, not claims of current implementation.

> **Engineering status:** source implementation, automated tests, deployment, database migration state, and Production verification are separate states. Do not infer that a feature is live merely because code or a migration exists.

## Start here

For an engineering handoff, read [`docs/ENGINEERING_HANDOFF.md`](docs/ENGINEERING_HANDOFF.md) after `AGENTS.md`. It links the proposed R1 PRD, architectural decisions, open decisions and the bounded first preparation task. It does not authorize feature coding, merge, Production changes or paid services.

New contributors should read these documents in order before changing code:

1. [`AGENTS.md`](AGENTS.md) — mandatory repository working agreement and safety rules.
2. [`docs/README.md`](docs/README.md) — documentation map and source-of-truth hierarchy.
3. [`docs/REPOSITORY_INVENTORY.md`](docs/REPOSITORY_INVENTORY.md) — current repository/capability inventory, architecture map, risks, and verified gaps.
4. [`docs/MVP_ROADMAP.md`](docs/MVP_ROADMAP.md) — evidence-based roadmap and P0/P1/P2 execution order.
5. [`docs/ACTIVE_WORK.md`](docs/ACTIVE_WORK.md) — concise current coordination snapshot; verify it against live GitHub before acting.
6. [`docs/ENGINEERING_WORKFLOW.md`](docs/ENGINEERING_WORKFLOW.md) — required Task → Branch → Test → PR → CI → Review → Owner Merge → Deployment/Verification workflow.
7. [`CONTRIBUTING.md`](CONTRIBUTING.md) — practical contributor setup, verification, and PR expectations.

## Repository map

| Path | Responsibility |
| --- | --- |
| `src/` | React/Rsbuild frontend, public website, authenticated platform UI, client services, and migration sources |
| `src/platform/` | School platform UI: dashboards, SIS, LMS, attendance, gradebook, assignments, AI, library |
| `server/platform/` | Express backend, auth, tenant/RBAC enforcement, persistence, routes, email, AI, storage |
| `src/db/migrations/` | PostgreSQL schema evolution; rollout is controlled separately from source changes |
| `test/` | Unit, integration, UI/journey, authorization, persistence, and PostgreSQL regression tests |
| `api/` | Vercel/serverless entry points; `api/index.js` is generated build output |
| `.github/workflows/` | CI and controlled operational workflows |
| `scripts/` | Development checks, preflight, verification, migration, and PostgreSQL tooling |
| `deploy/` | Deployment/runtime support material; presence does not prove active Production use |
| `docs/` | Architecture, inventory, roadmap, runbooks, decisions, and current work |

For the detailed inventory, use [`docs/REPOSITORY_INVENTORY.md`](docs/REPOSITORY_INVENTORY.md).

## Current product surface

The source tree includes substantial implementation for:

- identity, organization membership, roles, invitations, and tenant-aware access;
- school/SIS administration, academic structure, students, teachers, enrollments, and parent links;
- courses, curriculum, units, lessons, assignments, submissions, and gradebook;
- attendance, student behavior, parent/student dashboards, and navigation journeys;
- online assessments and question-bank source guarded by controlled schema/capability rollout;
- digital library/object-storage integration;
- AI platform integration and academic-context foundations;
- notifications, email paths, audit concepts, and public contact/demo flows.

Some capabilities remain **VERIFY / HARDEN**, migration-dependent, provider-dependent, or outside `main`. The authoritative status is the roadmap and inventory—not this summary.

## Technology baseline

- **Frontend:** React 19, TypeScript, Rsbuild 2, Tailwind CSS 4
- **Backend:** Node.js 22, Express 4, TypeScript/tsx, esbuild
- **Database:** PostgreSQL via `pg`; PGlite is used in parts of the test/tooling surface
- **Storage:** S3-compatible APIs through AWS SDK
- **AI:** Google GenAI integration
- **Email:** Nodemailer plus configured server-side provider paths
- **Package manager:** npm 11

Exact versions and scripts are defined by [`package.json`](package.json).

## Local development

### Prerequisites

Use the repository-declared runtime:

- Node.js `22.23.3`
- npm `11.9.0`

### Setup

```bash
git clone https://github.com/rtiqaa/rtiqaa-platform.git
cd rtiqaa-platform
npm ci
cp .env.example .env
npm run doctor
npm run dev
```

`.env.example` is a template. Never commit real credentials, private keys, student data, or Production secrets.

Docker Compose is available for supported local infrastructure. Do not point local development or tests at Production.

## Verification

Run the cheapest relevant focused tests first, then broaden before a PR is considered ready:

```bash
npm run lint
npm test
npm run build
```

Additional PostgreSQL/preflight checks may be required for persistence, identity, tenant, migration, attendance, assessment, or other database-sensitive work. Follow [`docs/ENGINEERING_WORKFLOW.md`](docs/ENGINEERING_WORKFLOW.md) and the affected tests/scripts rather than inventing a new verification path.

## Database and migrations

Migration files are source artifacts. Their presence does **not** mean they have been applied to a target environment.

Rules:

- never run a Production migration from ordinary feature work;
- migration-dependent features must record schema prerequisites and rollback/preflight evidence;
- Production migrations, destructive operations, deployment, secrets/settings changes, and paid capability enablement require explicit owner approval;
- verify the exact target environment after any approved rollout.

See [`docs/REPOSITORY_INVENTORY.md`](docs/REPOSITORY_INVENTORY.md) and the relevant runbooks for the current migration inventory.

## Engineering workflow

The required delivery path is:

**Issue/Task → Baseline → Branch → Red test/evidence → Implementation → Focused verification → Full gates → PR → Review → Owner merge → Deployment gate → Runtime verification**

Important rules:

- never push feature work directly to `main`;
- continue an existing task on its existing branch instead of creating duplicate branches;
- keep one focused task per branch/PR;
- inspect current `main`, open PRs, CI, and overlapping files before editing;
- security, auth, tenant isolation, student/parent data, grades, attendance, migrations, secrets, storage, and billing receive extra review;
- do not weaken tests/security to make CI green;
- the repository owner authorizes merges and Production actions.

Full policy: [`docs/ENGINEERING_WORKFLOW.md`](docs/ENGINEERING_WORKFLOW.md).

## Documentation model

Not every document has the same authority. Current source/tests and live GitHub evidence outrank architecture/design documents. Conceptual architecture documents describe intended direction and may include future-state components that are not implemented.

Use [`docs/README.md`](docs/README.md) to determine which document answers which question and whether it is operational, current-state, or future-state material.

## Definition of “done”

Use precise completion language:

- **Implemented** — connected source exists.
- **Tested** — specified tests passed in a stated environment.
- **CI verified** — required CI passed for the exact SHA.
- **Merged** — owner merged the change to `main`.
- **Deployed** — exact code/config/schema was deployed.
- **Production verified** — post-deploy runtime/user checks passed.

Do not collapse these states into a single claim of completion.

## Intellectual property and source availability

This repository is publicly viewable. It currently has no open-source license; see [`COPYRIGHT.md`](COPYRIGHT.md). Public visibility must not be described as an open-source license or permission for general reuse. Third-party dependencies and assets remain subject to their own licenses.

## Security and privacy

Rtiqa handles education and student-related data. Treat tenant boundaries, authorization, credentials, auditability, and data integrity as security-critical. Do not place secrets or personal student information in source, logs, screenshots, fixtures, issues, or PR descriptions unless the data is explicitly synthetic and safe.

Report suspected vulnerabilities privately to the repository owner rather than publishing exploit details in an issue.
