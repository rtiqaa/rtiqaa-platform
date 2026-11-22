# Assignment storage hardening

Continue on `engineering/foundation-hardening-20261112`. PR #181 was merged externally at `aa828e83b150e8a325d80260db6b4a5869ce05d0`; its tree exactly matches local `febb7dd`. Retain both histories on the same branch. No main mutation, Production deployment or migrations.

## Outcome and scope

Preserve every assignment/submission created at the same clock tick, reject grading metadata supplied to the memory submission writer, and record the latest accepted resubmission time in the authorized PostgreSQL path. Preserve scored work (including zero), tenant predicates, actor/enrollment/file checks and transaction lock order. Extract assignment memory lifecycle and PostgreSQL persistence behind the existing db/academicPersistence facades. No product feature or schema changes.

## Plan

- [x] Prove same-clock assignment/submission data loss and injected score/feedback in memory through real facade tests.
- [x] Extend the existing PostgreSQL route journey with a fixed older submitted_at value, then prove resubmission refreshes both response and stored timestamp. Keep timestamp unchanged after a graded resubmission denial.
- [x] Fix those defects; use existing random IDs and explicit student-write fields. Only add submitted_at=clock_timestamp() to the authorized resubmission upsert.
- [x] Extract MemoryAssignmentRepository over database-owned Maps and assignmentPersistence with unchanged SQL bodies/serializers. Preserve reset, file-reference and gradebook consumers.
- [x] Verify focused memory, API, grading, attachments, authorization and PostgreSQL/PGlite journeys; typecheck/build; full suite and isolated PostgreSQL in one remote CI run.
- [x] Independent review; one coherent update on the same branch and a follow-up PR (merged PR #181 cannot receive new commits).

## Acceptance and review focus

Distinct IDs for different students and tenants under a frozen clock; one ungraded resubmission retains its ID; omitted attachment clears consistently; zero grade blocks resubmission; wrong-tenant grading returns undefined; attempted score/feedback/gradedAt is ignored on student submission; host reset remains visible through extracted Maps. A successful PostgreSQL resubmission changes submitted_at, and rejected graded attempts do not. SQL extraction preserves membership filtering and transactional behavior.

Known local runtime limitations from the preceding package: tsx CLI Unix IPC and unavailable historical Git revisions. Use node --import tsx for local focused tests; report environment failures honestly and require ordinary CI with a full checkout. Tests/provider services use synthetic or isolated data only.

## Local verification and review

- Before the fix, four regressions failed: same-clock assignment IDs, same-clock submission IDs, grading metadata on creation, and stale PostgreSQL resubmission timestamp.
- After the fix, the focused group passed all 154 tests across 27 suites, covering assignment APIs/UI, PGlite authorization, universal identity, gradebook, attachments/storage, academic persistence and teacher access revocation.
- `npm run lint` (TypeScript) and `npm run build` passed. Generated `api/index.js` was restored; CI/deployment builds it from source.
- PostgreSQL method bodies, row serializers and membership-filtered selectors were compared with the baseline and preserved byte-for-byte during extraction.
- Independent read-only review found no blocking issues. No Production services or data were touched.
- Full ordinary suite and isolated PostgreSQL verification remain subject to the single remote CI run on the follow-up commit. Local test invocation: `node --import tsx --test --test-concurrency=1` with the focused files listed in the follow-up PR.

## PR #182 continuation — remaining quality findings

- Baseline: `main` remains `aa828e83b150e8a325d80260db6b4a5869ce05d0`; the existing task branch resumes from verified remote `1103e1e399e7fb1e848a83d478e6e1c612d4801a`. The checkout was clean. Open PR #180's changed files do not overlap the two storage modules changed here.
- CI #1108 on `1103e1e` passed all steps, including ordinary tests, isolated PostgreSQL identity/security and quiz guards, tenant RLS, Docker verification and dependency audit: https://github.com/rtiqa/rtiqa-website/actions/runs/43428859177. This supersedes the earlier pending-CI note for that baseline only.
- DeepSource run `544e75b6` still reports four JavaScript findings: two helper definitions below their first use in `metadataPatch.ts`, and two instance methods without instance dependencies in `service.ts`.
- Outcome: move the metadata serialization/cast helper declarations above their use and make the two private instance-independent finalization helpers static, updating their call sites. No method body, SQL, public API, tenant/uploader/admin guard, conditional transition or provider cleanup changes. No schema, migration, Production or provider configuration changes.
- Existing storage authorization, lifecycle, size and deterministic concurrency tests supply regression coverage; this is a declaration/call-site cleanup with no new behavior. DeepSource confirmation requires a new remote run; no analyzer configuration or test weakening is included.
- Local runtime: Node `22.23.3`, npm `11.9.0`. Initial sandboxed storage HTTP tests hit `listen EPERM` on loopback; the unchanged tests pass with local socket access outside that sandbox (46 passed, 0 failed/skipped). `npm run lint` and `npm run build` pass. Generated `api/index.js` was restored.
- `node scripts/test-identity-postgres.mjs --assignment-storage` passed all five tests against a disposable PostgreSQL 17 container, including simultaneous conditional transitions, tenant scope and deletion-state preservation. The runner removed the container afterwards.
- `npm test` passed: 1,447 tests passed, 0 failed, 0 cancelled, 5 skipped across 216 suites. The five ordinary-suite skips remain explicit; the relevant PostgreSQL storage journey was separately executed above. `git diff --check` passed. Independent read-only review found no blocking findings and confirmed unchanged helper bodies, SQL generation, guards and provider cleanup. New remote CI/DeepSource results remain pending after the follow-up push; no merge or Production action is authorized by this evidence.
