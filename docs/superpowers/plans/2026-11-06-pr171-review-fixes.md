# PR 171 review fixes

Goal: resolve the concrete DeepSource findings on `refactor/modular-architecture-v1` at `a2230dc1695d963d2bf1a1f33aa0a930c5ca378e`, preserving API, tenant and academic behavior.

Scope: the flagged read models, curriculum-link cleanup, extracted library/student UI and their existing regression tests. No dependency, schema, migration, provider or Production configuration changes. Vercel membership is a separate account issue.

1. Verify the exact source snapshot and run the existing focused tests before editing.
2. Add iframe capability regression assertions; observe missing sandbox failures.
3. Reduce flagged function/JSX complexity through small helpers; use module-scoped arrow bindings and descriptive test identifiers. Preserve strict undefined assertions rather than deleting expected arguments.
4. Sandbox video and interactive frames without granting same-origin or top-navigation privileges; retain existing direct-link actions.
5. Run focused tests, TypeScript, full tests and build; inspect the generated bundle and full diff. Obtain a fresh review before pushing one atomic commit to the existing PR branch.

Review focus: filter truthiness/order, empty/NaN grade boundaries, foreign-tenant unit links, registration handlers, media controls and sandbox capabilities.

Acceptance: focused checks pass locally; record full-suite environment failures rather than weakening tests. Exact remote HEAD is checked before atomic update; new CI must pass before merge recommendation. No merge or Production operation is authorized here.

## Execution evidence

- Baseline focused suite: 55 passed. Sandbox assertions failed on both missing attributes before the fix.
- Final focused suite: 57 passed. TypeScript and full production build passed; patch whitespace check passed.
- Full local suite via `node --import tsx --test --test-concurrency=1 test/*.test.ts`: 1,246 passed, 25 failed, 5 skipped. Fourteen failures in `attendance_preflight_tls.test.ts` are blocked by the local tsx CLI IPC socket restriction; ten in `attendance_preflight_workflow_security.test.ts` and `database_workflow_security.test.ts` require historical Git objects missing from this reconstructed snapshot. The remaining PWA icon failure was resolved by retrieving the unchanged original binary files; all four `pwa_install_contract.test.ts` tests then passed. No repository test or runtime policy was bypassed or weakened. Local Node is 24.22.1; CI uses the declared 22.23.3.
- Independent review found no actionable correctness issues in the 15 source/test diffs. Sandbox permissions intentionally exclude same-origin/top navigation; live embedded providers requiring cookies/storage may need the existing direct-link fallback. Browser/provider compatibility is not claimed.
- `api/index.js` was regenerated for build verification only. Do not race PR #170 on this shared generated file; refresh this branch from owner-merged main and reconcile the generated bundle before final integration.
- Production touched: no. Migration executed: no. Manual deployment performed: no. Existing branch CI/preview integrations may run automatically after the source update.

## Integration after owner merge of PR 170

- Owner merged PR 170 into main at `d90f08c6f31c0b4fd2db33cf9354589cbd3b99be`. PR 171 CI #1000 and Vercel passed at `d1da6008ccda19a3b9b02a33968c0e5af2af4f2e`.
- DeepSource's new findings were three complexity values of 6 and one const-helper used before definition. Extracted small type-count/media/statistics helpers and moved the seeding helper before hook registration. No behavior, DOM or sandbox-permission change is intended.
- Integrated the three main-owned files without modifying their source bytes; regenerated the combined API bundle with the locked esbuild version and the existing trailing-whitespace policy. Generated blob SHA is verified against the local build.
- Combined student/read-model/UI regressions: 122 passed, 0 failed. TypeScript, full build and whitespace checks passed. Independent review approved the four small corrections and byte-identical route integration.
- Repeated full local suite: 1,247 passed, 24 failed, 5 skipped. All failures remain in the same three historical-Git/tsx-IPC test files documented above; the PWA failure is gone. The combined generated bundle also passed 12 handler guard/context checks. Exact-head remote CI remains the acceptance gate. No feature merge into main, migration or manual deployment is performed here.

## Corrections from the supplied DeepSource report

- Removed 15 unused named imports from the library/student pages using TypeScript symbol-reference analysis; both pages now have zero unused named imports in that audit.
- Converted the stateless test helper to a module-scoped generic arrow and retained the isolated library rejection assertion's strict undefined comparison.
- Extracted dossier score arithmetic into `studentDossierReadModels.ts`, preserving the existing empty result of 92, zero-max fallback of 100, lookup timing, score-zero handling, negative/nonfinite values and rounding. Three characterization tests failed before the helper existed, then passed.
- Consolidated the byte-identical STUDENT and PARENT library visibility branches without changing their eligibility gates or resource predicate. Caller tenant selection remains unchanged.
- Node 22.23.3 is now available locally. All 32 focused projection/read-model/UI tests, TypeScript and the complete production build passed on that exact version. A broader Node 24 run had 97 passes and one native V8 JIT crash; all 5 cases in that file passed when rerun on Node 22.23.3.
- Full local suite: 1,250 passed, 24 failed, 5 skipped, with the same 14 tsx-IPC and 10 historical-Git failures as before. The TLS file was also checked on Node 22 and retains the same EPERM restriction; no test or security policy was weakened.
- Independent review found no actionable issues in this focused delta. The root page complexity and remaining registration-modal nesting from the supplied report are not claimed fixed by this pass; broad page rewrites and analyzer suppression are outside this correction. The next exact-head DeepSource report/metrics determines the remaining work.
- Regenerated the API bundle from the checked sources; no dependency, schema, migration, provider configuration or Production change.
