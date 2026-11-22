# Rtiqa — Current Architecture

> Status: current-state reference. This document describes the repository as implemented today. Future-state blueprints remain separate and are not proof of deployed capability.

## Runtime shape

Rtiqa currently ships the public website and authenticated education platform from one React/Rsbuild/TypeScript repository, with a Node/Express platform backend exposed through the deployment entrypoint under `api/`.

Primary implementation areas:

- `src/` — React UI, public website, authenticated platform UI, client services, and database migration sources.
- `src/platform/` — authenticated platform routes, pages, contexts, and client-side platform services.
- `server/platform/` — authentication, authorization/RBAC, tenant-aware persistence, academic APIs, notifications, audit, AI, email, and storage integration.
- `src/db/migrations/` — ordered PostgreSQL schema migrations.
- `test/` — unit, regression, journey, security, persistence, and PostgreSQL-backed tests.
- `api/` — deployment/serverless entrypoint and generated server bundle.
- `.github/workflows/` — CI plus explicitly controlled production preflight/migration workflows.

## Architectural boundaries

### Web UI

React + Rsbuild + TypeScript is the active frontend stack. The repository contains both the public marketing experience and the signed-in school platform. Treat planned domain separation such as `app.rtiqa.com`, `api.rtiqa.com`, or a separate AI service as future architecture unless deployment evidence proves otherwise.

### Platform API

The active backend is Node/Express. `server/platform/` contains the platform HTTP routes and services. Do not infer a NestJS, FastAPI, Go, Redis, Qdrant, or separate microservice deployment from older blueprint documents.

### Identity, tenancy, and authorization

The platform is multi-tenant. Authorization is enforced through authenticated membership/role context and tenant-aware persistence. Sensitive changes must preserve authorized same-tenant access while denying wrong-role, cross-tenant, and revoked-relation access.

### PostgreSQL

PostgreSQL is the system of record for durable platform data. Schema truth comes from migration files plus persistence code and PostgreSQL regression tests, not conceptual SQL examples in architecture documents.

### External integrations

The codebase contains integration paths for object storage, email, and Google AI. Presence of integration code or environment placeholders does not by itself prove provider configuration or Production acceptance.

## Capability status rule

Use this evidence ladder when describing a feature:

`Implemented → Locally tested → CI verified → Preview accepted → Production deployed → Production verified`

Never collapse these stages into “complete”. A migration-dependent feature can be implemented and CI-green while still unavailable in Production.

## Known structural debt

- `server/platform/db.ts` and `server/platform/academicPersistence.ts` are high-risk concentration points and should be decomposed incrementally behind tests.
- Several platform pages are large and should be split only through focused, behavior-preserving tasks.
- `api/index.js` is generated deployment output; source code remains the review authority.
- Historical architecture documents mix current and target-state decisions. This file is the current-state reference.

## Related references

- `docs/REPOSITORY_INVENTORY.md` — repository inventory and evidence.
- `docs/MVP_ROADMAP.md` — ordered delivery roadmap.
- `docs/ENGINEERING_WORKFLOW.md` — engineering gates and delivery process.
- `docs/DATABASE.md` — database source of truth and migration policy.
- `docs/TESTING.md` — verification strategy.
- `docs/DEPLOYMENT.md` — deployment and Production safety policy.
- `docs/PLATFORM_ARCHITECTURE.md` — blueprint/target-state architecture; not current-state evidence.
- `docs/DATA_ARCHITECTURE.md` — conceptual data architecture; not canonical schema truth.
