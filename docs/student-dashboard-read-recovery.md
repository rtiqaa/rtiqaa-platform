# Student dashboard read recovery

Base: f9d66dfb44766441d4885b82b135e8632d43d442
Branch: fix/student-dashboard-read-recovery

Scope: StudentDashboardPage.tsx, test/student_dashboard_reads_ui.test.ts, this record. PR85 AI, PR86 library and PR87 assessments own separate paths; docs/ACTIVE_WORK.md remains owned by PR87. Execute sequentially; no production, migrations, merge or deployment.

Root cause: failed initial dashboard reads leave stats null but end loading; optional-chain defaults present a failed read as empty academic data. Async completion also updates state after unmount.

Acceptance: safe visible error instead of academic zero/empty placeholders; explicit read-only retry; synchronous duplicate guard; ignore late completion after unmount; stale retry controls cannot trigger reads after success; preserve real zeros and existing navigation; explicit successful-empty course state.

Plan: add real-component controlled API/hook regressions; prove failures via existing Node22 CI; implement minimal page lifecycle guards; run full lint/build/tests and isolated PostgreSQL CI; review exact diff; leave PR for user merge. Tests simulate component hooks and API boundaries, not live browser or production.
