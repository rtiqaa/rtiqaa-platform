// Bundled release contract: do not discover SQL files from the deployment filesystem.
// Keep source parity enforced by migration_readiness.test.ts when adding migrations.
export const REQUIRED_MIGRATIONS = [
 '001_initial_schema',
 '002_universal_identity_and_sis',
 '003_durable_identity',
 '004_attendance_session_notes',
 '005_attendance_session_integrity',
 '006_ai_usage_membership_context',
 '007_online_assessments',
 '008_question_bank',
 '009_durable_notifications',
 '010_background_jobs',
 '011_content_publication',
 '012_personal_learning_progress',
 '013_tenant_relationship_integrity',
 '014_academic_core_tenant_relationships',
 '015_identity_sis_tenant_relationships',
 '090_personal_learning_progress',
 '091_personal_learning_events',
 '092_global_feature_interest',
] as const;

export const REQUIRED_MIGRATION_VERSION = REQUIRED_MIGRATIONS[REQUIRED_MIGRATIONS.length - 1];

export const getMissingMigrations = (appliedVersions: Iterable<string>): string[] => {
 const applied = new Set(appliedVersions);
 return REQUIRED_MIGRATIONS.filter(version => !applied.has(version));
};
