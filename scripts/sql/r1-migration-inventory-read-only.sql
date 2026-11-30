-- Rtiqa R1 schema/ledger inventory: READ ONLY. No migration or marker writes.
-- Run only against an explicitly selected, approved database with verified TLS.
-- Production evidence must be reconciled with a restore-tested backup, exact
-- migration source hashes, and a separate authorized application procedure.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '2s';

-- Never substitute a shadow ledger or an unexpected selected schema.
DO $audit$
BEGIN
  IF current_schema() <> 'public' OR to_regclass('public._schema_migrations') IS NULL
     OR to_regclass('_schema_migrations') IS DISTINCT FROM to_regclass('public._schema_migrations')
  THEN RAISE EXCEPTION 'R1_SCHEMA_OR_LEDGER_NOT_AUTHENTICATED';
  END IF;
END
$audit$;

SELECT current_database() AS database_name, current_schema() AS schema_name,
       current_setting('transaction_read_only') AS read_only,
       current_user AS inspecting_role,
       rolsuper, rolbypassrls
FROM pg_roles WHERE rolname = current_user;

-- Source-controlled release gate; no marker is inserted or synthesized.
WITH expected_migrations(version) AS (VALUES
  ('001_initial_schema'),
  ('002_universal_identity_and_sis'),
  ('003_durable_identity'),
  ('004_attendance_session_notes'),
  ('005_attendance_session_integrity'),
  ('006_ai_usage_membership_context'),
  ('007_online_assessments'),
  ('008_question_bank'),
  ('009_durable_notifications'),
  ('010_background_jobs'),
  ('011_content_publication'),
  ('012_personal_learning_progress'),
  ('013_tenant_relationship_integrity'),
  ('014_academic_core_tenant_relationships'),
  ('015_identity_sis_tenant_relationships'),
  ('090_personal_learning_progress'),
  ('091_personal_learning_events'),
  ('092_global_feature_interest')
)
SELECT e.version,
       EXISTS (SELECT 1 FROM public._schema_migrations m WHERE m.version=e.version) AS recorded
FROM expected_migrations e ORDER BY e.version;

-- Presence, RLS and policy counts are only a preliminary signal.
-- A recorded migration without its actual objects/constraints is DRIFT.
WITH expected_relations(migration,relation_name,requires_forced_rls) AS (VALUES
  ('007_online_assessments','assessment_quizzes',false),
  ('007_online_assessments','quiz_questions',false),
  ('007_online_assessments','quiz_attempts',false),
  ('007_online_assessments','quiz_attempt_answers',false),
  ('008_question_bank','question_bank_items',true),
  ('009_durable_notifications','notifications',true),
  ('010_background_jobs','outbox_jobs',false),
  ('011_content_publication','published_content_items',false),
  ('011_content_publication','content_rights',false),
  ('011_content_publication','published_content_versions',false),
  ('011_content_publication','content_publication_reviews',false),
  ('012_personal_learning_progress','personal_learning_activity_progress',true),
  ('012_personal_learning_progress','personal_learning_attempts',true),
  ('090_personal_learning_progress','personal_learning_progress',true),
  ('091_personal_learning_events','personal_learning_events',true),
  ('092_global_feature_interest','global_feature_interest',true)
)
SELECT e.migration,e.relation_name,
       c.oid IS NOT NULL AS present,
       c.relkind,c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced,e.requires_forced_rls,
       (SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid) AS policy_count
FROM expected_relations e
LEFT JOIN pg_namespace n ON n.nspname='public'
LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=e.relation_name
ORDER BY e.migration,e.relation_name;

-- Migration 006 may be present without its application-ledger marker.
-- Validate source structure rather than reapplying DDL or faking the marker.
SELECT EXISTS(SELECT 1 FROM information_schema.columns
              WHERE table_schema='public' AND table_name='ai_usage'
                AND column_name='membership_id'
                AND data_type='character varying' AND character_maximum_length=64) AS ai_membership_column,
       EXISTS(SELECT 1 FROM pg_constraint
              WHERE conrelid=to_regclass('public.organization_memberships')
                AND conname='uq_memberships_id_org_user' AND contype='u') AS membership_unique_constraint,
       EXISTS(SELECT 1 FROM pg_constraint
              WHERE conrelid=to_regclass('public.ai_usage')
                AND conname='fk_ai_usage_membership_context' AND contype='f' AND convalidated) AS ai_membership_fk;

-- Diff definitions against the exact migration SQL and an approved reference.
-- Inspect all tenant and personal account policies, not merely their counts.
SELECT c.relname AS relation_name, a.attname AS column_name,
       format_type(a.atttypid,a.atttypmod) AS column_type,
       a.attnotnull AS not_null,pg_get_expr(d.adbin,d.adrelid) AS default_expr
FROM pg_class c
JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
WHERE n.nspname='public' AND c.relname IN (
  'ai_usage','organization_memberships','assessment_quizzes','quiz_questions',
  'quiz_attempts','quiz_attempt_answers','question_bank_items',
  'personal_learning_activity_progress','personal_learning_attempts',
  'personal_learning_progress','personal_learning_events',
  'grade_levels','classrooms','courses','teacher_assignments','student_enrollments',
  'subjects','academic_years'
)
ORDER BY c.relname,a.attnum;

SELECT c.relname AS relation_name, co.conname, co.contype,
       co.convalidated,pg_get_constraintdef(co.oid) AS definition
FROM pg_constraint co
JOIN pg_class c ON c.oid=co.conrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN (
  'ai_usage','organization_memberships','assessment_grades','assessment_quizzes',
  'quiz_questions','quiz_attempts','quiz_attempt_answers','question_bank_items',
  'terms',
  'personal_learning_activity_progress','personal_learning_attempts',
  'personal_learning_progress','personal_learning_events',
  'grade_levels','classrooms','courses','teacher_assignments','student_enrollments',
  'subjects','academic_years'
)
ORDER BY c.relname,co.conname;

SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
FROM pg_policies
WHERE schemaname='public' AND tablename IN (
  'assessment_quizzes','quiz_questions','quiz_attempts',
  'quiz_attempt_answers','question_bank_items','notifications',
  'personal_learning_activity_progress','personal_learning_attempts',
  'personal_learning_progress','personal_learning_events',
  'grade_levels','classrooms','courses','teacher_assignments','student_enrollments',
  'subjects','academic_years','global_feature_interest'
)
ORDER BY tablename,policyname;

-- Production 008 must use the same app.current_tenant_id context as the
-- Postgres middleware. A current_organization_id policy is known drift.
SELECT CASE
         WHEN count(*)=1 AND bool_and(
           qual LIKE '%app.current_tenant_id%' AND
           with_check LIKE '%app.current_tenant_id%')
         THEN 'ALIGNED'
         WHEN count(*)=0 THEN 'MISSING_POLICY'
         ELSE 'DRIFT_STOP'
       END AS question_bank_policy_contract
FROM pg_policies
WHERE schemaname='public' AND tablename='question_bank_items'
  AND policyname='question_bank_tenant_isolation';

-- Count legacy cross-tenant term/year references before validating migration 013.
-- A non-zero result requires an approved remediation plan; do not delete or rewrite rows here.
SELECT
  count(*) FILTER (WHERE year_row.id IS NULL)::bigint AS missing_academic_year_links,
  count(*) FILTER (
    WHERE year_row.id IS NOT NULL
      AND term_row.organization_id <> year_row.organization_id
  )::bigint AS cross_tenant_term_year_links
FROM public.terms term_row
LEFT JOIN public.academic_years year_row
  ON year_row.id = term_row.academic_year_id;

-- Read-only preflight for migration 014. Each count is a legacy relationship
-- that cannot be validated by its new tenant-scoped composite foreign key.
SELECT
  (SELECT count(*) FROM public.classrooms child
   LEFT JOIN public.grade_levels parent ON parent.id = child.grade_level_id
   WHERE parent.id IS NULL OR parent.organization_id <> child.organization_id)::bigint
    AS classroom_grade_level_mismatches,
  (SELECT count(*) FROM public.courses child
   LEFT JOIN public.subjects parent ON parent.id = child.subject_id
   WHERE parent.id IS NULL OR parent.organization_id <> child.organization_id)::bigint
    AS course_subject_mismatches,
  (SELECT count(*) FROM public.courses child
   LEFT JOIN public.terms parent ON parent.id = child.term_id
   WHERE parent.id IS NULL OR parent.organization_id <> child.organization_id)::bigint
    AS course_term_mismatches,
  (SELECT count(*) FROM public.courses child
   LEFT JOIN public.classrooms parent ON parent.id = child.classroom_id
   WHERE parent.id IS NULL OR parent.organization_id <> child.organization_id)::bigint
    AS course_classroom_mismatches,
  (SELECT count(*) FROM public.courses child
   LEFT JOIN public.organization_memberships membership
     ON membership.user_id = child.teacher_id
    AND membership.organization_id = child.organization_id
   WHERE membership.id IS NULL)::bigint
    AS course_teacher_membership_mismatches,
  (SELECT count(*) FROM public.teacher_assignments child
   LEFT JOIN public.organization_memberships membership
     ON membership.user_id = child.teacher_id
    AND membership.organization_id = child.organization_id
   WHERE membership.id IS NULL)::bigint
    AS teacher_assignment_membership_mismatches,
  (SELECT count(*) FROM public.teacher_assignments child
   LEFT JOIN public.courses parent ON parent.id = child.course_id
   WHERE child.course_id IS NOT NULL
     AND (parent.id IS NULL OR parent.organization_id <> child.organization_id))::bigint
    AS teacher_assignment_course_mismatches,
  (SELECT count(*) FROM public.teacher_assignments child
   LEFT JOIN public.subjects parent ON parent.id = child.subject_id
   WHERE parent.id IS NULL OR parent.organization_id <> child.organization_id)::bigint
    AS teacher_assignment_subject_mismatches,
  (SELECT count(*) FROM public.teacher_assignments child
   LEFT JOIN public.classrooms parent ON parent.id = child.classroom_id
   WHERE parent.id IS NULL OR parent.organization_id <> child.organization_id)::bigint
    AS teacher_assignment_classroom_mismatches,
  (SELECT count(*) FROM public.teacher_assignments child
   LEFT JOIN public.academic_years parent ON parent.id = child.academic_year_id
   WHERE child.academic_year_id IS NOT NULL
     AND (parent.id IS NULL OR parent.organization_id <> child.organization_id))::bigint
    AS teacher_assignment_year_mismatches,
  (SELECT count(*) FROM public.student_enrollments child
   LEFT JOIN public.organization_memberships membership
     ON membership.user_id = child.student_id
    AND membership.organization_id = child.organization_id
   WHERE membership.id IS NULL)::bigint
    AS student_enrollment_membership_mismatches,
  (SELECT count(*) FROM public.student_enrollments child
   LEFT JOIN public.classrooms parent ON parent.id = child.classroom_id
   WHERE parent.id IS NULL OR parent.organization_id <> child.organization_id)::bigint
    AS student_enrollment_classroom_mismatches,
  (SELECT count(*) FROM public.student_enrollments child
   LEFT JOIN public.academic_years parent ON parent.id = child.academic_year_id
   WHERE parent.id IS NULL OR parent.organization_id <> child.organization_id)::bigint
    AS student_enrollment_year_mismatches;

-- Explicit rollback even though the transaction is read only.
ROLLBACK;
