# Academic tenant relationship inventory — execution record

## Scope
This inventory is a read-only database catalog audit for the academic/SIS tenant boundary. It is designed to run against an isolated PostgreSQL database first, then against production in read-only mode after authorization. It does not create objects, change grants, alter RLS, or modify data.

## Query artifact
- `scripts/sql/academic-tenant-relationship-audit.sql`
- Query 1 lists foreign keys between tenant-bearing tables and marks whether the FK itself maps `child.organization_id` to `parent.organization_id`.
- Query 2 reports RLS enabled/forced flags and table-owner role attributes for tenant-bearing tables.
- Query 3 lists primary/unique constraints that may be candidates for composite FK targets.

## Evidence collected from repository source (main)
The current schema defines organization-scoped rows but many legacy relationships use single-column foreign keys. Confirmed examples include:
- `terms.academic_year_id -> academic_years.id`
- `classrooms.grade_level_id -> grade_levels.id`
- `courses.subject_id/term_id/teacher_id/classroom_id` to single IDs
- `student_enrollments.student_id/classroom_id/academic_year_id` to single IDs
- `teacher_assignments.teacher_id/course_id/subject_id/classroom_id/academic_year_id`
- `parent_student_links.parent_id/student_id`
- `student_records.student_id`
- `lessons.course_id`, `assignments.course_id`, `submissions.assignment_id/student_id`
- `assessments.course_id/subject_id/classroom_id/term_id/academic_year_id`
- `attendance_sessions.classroom_id/course_id/opened_by` and attendance record references.

These are source-level findings, not a claim that invalid cross-tenant rows currently exist. Application-layer validation exists on selected write paths, but single-column FKs do not independently prove tenant equality.

## Existing stronger pattern
Migration `007_online_assessments.sql` demonstrates the intended PostgreSQL pattern for quiz data: composite references carrying `organization_id` alongside the referenced ID. Its pattern should be reused only after checking historical data, uniqueness, delete semantics, and compatibility for each relationship.

## Important RLS qualification
The schema and tests enable RLS and exercise a non-owner application role. The RLS test also explicitly demonstrates that a table-owner connection can bypass RLS when FORCE ROW LEVEL SECURITY is absent. This is a documented PostgreSQL behavior, not proof that the deployed application role is unsafe. The actual production runtime role, grants, ownership, and BYPASSRLS attribute remain unverified from repository source.

## Execution status
- [x] Repository source inspection on `main`.
- [x] Read-only catalog audit SQL added.
- [ ] Execute against isolated PostgreSQL and retain result counts.
- [ ] Execute read-only against production after confirming the connection role and access approval.
- [ ] Classify every ID-only relationship and define explicit exceptions.
- [ ] Design additive constraints and data preflight.
- [ ] Add regression tests proving direct SQL cross-tenant inserts/updates fail.

## Safety
Do not apply DDL, FORCE RLS, cleanup updates/deletes, or delete-action changes as part of this audit. Any production migration remains a separate approval gate.
