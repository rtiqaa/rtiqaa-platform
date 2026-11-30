-- Read-only preflight for migration 015. Run against an explicitly selected
-- database before applying the migration. Never modify legacy rows automatically.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '2s';

SELECT
  (SELECT count(*) FROM organization_memberships WHERE role='SUPER_ADMIN')::bigint AS legacy_platform_admin_memberships,
  (SELECT count(*) FROM users u LEFT JOIN classrooms c ON c.id=u.classroom_id
    WHERE u.classroom_id IS NOT NULL AND (c.id IS NULL OR u.organization_id IS NULL OR c.organization_id<>u.organization_id))::bigint AS user_classroom_mismatches,
  (SELECT count(*) FROM organization_memberships m LEFT JOIN classrooms c ON c.id=m.classroom_id
    WHERE m.classroom_id IS NOT NULL AND (c.id IS NULL OR c.organization_id<>m.organization_id))::bigint AS membership_classroom_mismatches,
  (SELECT count(*) FROM parent_student_links l
    LEFT JOIN organization_memberships p ON p.user_id=l.parent_id AND p.organization_id=l.organization_id
    LEFT JOIN organization_memberships s ON s.user_id=l.student_id AND s.organization_id=l.organization_id
    WHERE p.id IS NULL OR s.id IS NULL)::bigint AS parent_student_membership_mismatches,
  (SELECT count(*) FROM student_records r
    LEFT JOIN organization_memberships m ON m.user_id=r.student_id AND m.organization_id=r.organization_id
    WHERE m.id IS NULL)::bigint AS student_record_membership_mismatches,
  (SELECT count(*) FROM student_profiles p
    LEFT JOIN grade_levels g ON g.id=p.grade_level_id
    LEFT JOIN classrooms c ON c.id=p.classroom_id
    LEFT JOIN organization_memberships m ON m.user_id=p.claimed_by_user_id AND m.organization_id=p.organization_id
    WHERE (p.grade_level_id IS NOT NULL AND (g.id IS NULL OR g.organization_id<>p.organization_id))
       OR (p.classroom_id IS NOT NULL AND (c.id IS NULL OR c.organization_id<>p.organization_id))
       OR (p.claimed_by_user_id IS NOT NULL AND m.id IS NULL))::bigint AS student_profile_relationship_mismatches,
  (SELECT count(*) FROM parent_link_tokens t
    LEFT JOIN student_profiles p ON p.id=t.student_profile_id AND p.organization_id=t.organization_id
    LEFT JOIN organization_memberships used_m ON used_m.user_id=t.used_by_user_id AND used_m.organization_id=t.organization_id
    LEFT JOIN organization_memberships created_m ON created_m.user_id=t.created_by AND created_m.organization_id=t.organization_id
    WHERE p.id IS NULL
       OR (t.used_by_user_id IS NOT NULL AND used_m.id IS NULL)
       OR created_m.id IS NULL)::bigint AS parent_link_token_relationship_mismatches;

ROLLBACK;
