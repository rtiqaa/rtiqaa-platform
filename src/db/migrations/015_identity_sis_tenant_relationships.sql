-- Migration 015: tenant-bound identity and SIS profile relationships.
-- Legacy mismatches are preserved for explicit preflight/remediation. NOT VALID
-- constraints enforce every new or changed row without silently rewriting data.
-- Apply only after reviewing scripts/sql/015-identity-sis-tenant-preflight.sql.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='classrooms'::regclass AND conname='uq_classrooms_org_id') THEN
    ALTER TABLE classrooms ADD CONSTRAINT uq_classrooms_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='student_profiles'::regclass AND conname='uq_student_profiles_org_id') THEN
    ALTER TABLE student_profiles ADD CONSTRAINT uq_student_profiles_org_id UNIQUE (organization_id, id);
  END IF;
END $$;

-- Remove ID-only constraints whose delete actions could cross tenant boundaries.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_classroom_id_fkey;
ALTER TABLE organization_memberships DROP CONSTRAINT IF EXISTS organization_memberships_classroom_id_fkey;
ALTER TABLE parent_student_links DROP CONSTRAINT IF EXISTS parent_student_links_parent_id_fkey;
ALTER TABLE parent_student_links DROP CONSTRAINT IF EXISTS parent_student_links_student_id_fkey;
ALTER TABLE student_records DROP CONSTRAINT IF EXISTS student_records_student_id_fkey;
ALTER TABLE student_profiles DROP CONSTRAINT IF EXISTS student_profiles_grade_level_id_fkey;
ALTER TABLE student_profiles DROP CONSTRAINT IF EXISTS student_profiles_classroom_id_fkey;
ALTER TABLE student_profiles DROP CONSTRAINT IF EXISTS student_profiles_claimed_by_user_id_fkey;
ALTER TABLE parent_link_tokens DROP CONSTRAINT IF EXISTS parent_link_tokens_student_profile_id_fkey;
ALTER TABLE parent_link_tokens DROP CONSTRAINT IF EXISTS parent_link_tokens_used_by_user_id_fkey;
ALTER TABLE parent_link_tokens DROP CONSTRAINT IF EXISTS parent_link_tokens_created_by_fkey;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='users'::regclass AND conname='fk_users_classroom_tenant') THEN
    ALTER TABLE users ADD CONSTRAINT fk_users_classroom_tenant
      FOREIGN KEY (organization_id, classroom_id)
      REFERENCES classrooms (organization_id, id)
      ON DELETE SET NULL (classroom_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='users'::regclass AND conname='ck_users_classroom_requires_org') THEN
    ALTER TABLE users ADD CONSTRAINT ck_users_classroom_requires_org
      CHECK (classroom_id IS NULL OR organization_id IS NOT NULL) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='organization_memberships'::regclass AND conname='ck_memberships_no_platform_super_admin') THEN
    ALTER TABLE organization_memberships ADD CONSTRAINT ck_memberships_no_platform_super_admin
      CHECK (role <> 'SUPER_ADMIN') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='organization_memberships'::regclass AND conname='fk_memberships_classroom_tenant') THEN
    ALTER TABLE organization_memberships ADD CONSTRAINT fk_memberships_classroom_tenant
      FOREIGN KEY (organization_id, classroom_id)
      REFERENCES classrooms (organization_id, id)
      ON DELETE SET NULL (classroom_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='parent_student_links'::regclass AND conname='fk_parent_student_links_parent_membership') THEN
    ALTER TABLE parent_student_links ADD CONSTRAINT fk_parent_student_links_parent_membership
      FOREIGN KEY (parent_id, organization_id)
      REFERENCES organization_memberships (user_id, organization_id)
      ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='parent_student_links'::regclass AND conname='fk_parent_student_links_student_membership') THEN
    ALTER TABLE parent_student_links ADD CONSTRAINT fk_parent_student_links_student_membership
      FOREIGN KEY (student_id, organization_id)
      REFERENCES organization_memberships (user_id, organization_id)
      ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='student_records'::regclass AND conname='fk_student_records_student_membership') THEN
    ALTER TABLE student_records ADD CONSTRAINT fk_student_records_student_membership
      FOREIGN KEY (student_id, organization_id)
      REFERENCES organization_memberships (user_id, organization_id)
      ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='student_profiles'::regclass AND conname='fk_student_profiles_grade_tenant') THEN
    ALTER TABLE student_profiles ADD CONSTRAINT fk_student_profiles_grade_tenant
      FOREIGN KEY (organization_id, grade_level_id)
      REFERENCES grade_levels (organization_id, id)
      ON DELETE SET NULL (grade_level_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='student_profiles'::regclass AND conname='fk_student_profiles_classroom_tenant') THEN
    ALTER TABLE student_profiles ADD CONSTRAINT fk_student_profiles_classroom_tenant
      FOREIGN KEY (organization_id, classroom_id)
      REFERENCES classrooms (organization_id, id)
      ON DELETE SET NULL (classroom_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='student_profiles'::regclass AND conname='fk_student_profiles_claimed_user_membership') THEN
    ALTER TABLE student_profiles ADD CONSTRAINT fk_student_profiles_claimed_user_membership
      FOREIGN KEY (claimed_by_user_id, organization_id)
      REFERENCES organization_memberships (user_id, organization_id)
      ON DELETE SET NULL (claimed_by_user_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='parent_link_tokens'::regclass AND conname='fk_parent_link_tokens_profile_tenant') THEN
    ALTER TABLE parent_link_tokens ADD CONSTRAINT fk_parent_link_tokens_profile_tenant
      FOREIGN KEY (organization_id, student_profile_id)
      REFERENCES student_profiles (organization_id, id)
      ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='parent_link_tokens'::regclass AND conname='fk_parent_link_tokens_used_user_membership') THEN
    ALTER TABLE parent_link_tokens ADD CONSTRAINT fk_parent_link_tokens_used_user_membership
      FOREIGN KEY (used_by_user_id, organization_id)
      REFERENCES organization_memberships (user_id, organization_id)
      ON DELETE SET NULL (used_by_user_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='parent_link_tokens'::regclass AND conname='fk_parent_link_tokens_created_by_membership') THEN
    ALTER TABLE parent_link_tokens ADD CONSTRAINT fk_parent_link_tokens_created_by_membership
      FOREIGN KEY (created_by, organization_id)
      REFERENCES organization_memberships (user_id, organization_id)
      ON DELETE CASCADE NOT VALID;
  END IF;
END $$;
