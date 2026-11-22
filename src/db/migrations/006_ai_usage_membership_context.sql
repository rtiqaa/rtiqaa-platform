-- Additive membership context for usage accounting. No historical backfill.
-- Execute SQL and its history marker transactionally through an approved rollout.
-- This file neither applies nor marks migration 005.
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS membership_id VARCHAR(64);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='ai_usage' AND column_name='membership_id'
      AND data_type='character varying' AND character_maximum_length=64
      AND is_nullable='YES' AND column_default IS NULL
  ) THEN
    RAISE EXCEPTION 'AI_USAGE_006_UNSUPPORTED_COLUMN: inspect membership_id before applying 006';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='organization_memberships'::regclass
    AND conname='uq_memberships_id_org_user') THEN
    ALTER TABLE organization_memberships ADD CONSTRAINT uq_memberships_id_org_user
      UNIQUE (id, organization_id, user_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='organization_memberships'::regclass
    AND conname='uq_memberships_id_org_user' AND contype='u' AND NOT condeferrable
    AND pg_get_constraintdef(oid)='UNIQUE (id, organization_id, user_id)') THEN
    RAISE EXCEPTION 'AI_USAGE_006_UNSUPPORTED_UNIQUE: inspect membership target constraint';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='ai_usage'::regclass
    AND conname='fk_ai_usage_membership_context') THEN
    ALTER TABLE ai_usage ADD CONSTRAINT fk_ai_usage_membership_context
      FOREIGN KEY (membership_id, organization_id, user_id)
      REFERENCES organization_memberships(id, organization_id, user_id)
      MATCH SIMPLE ON DELETE NO ACTION DEFERRABLE INITIALLY IMMEDIATE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='ai_usage'::regclass
    AND conname='fk_ai_usage_membership_context' AND contype='f' AND convalidated
    AND condeferrable AND NOT condeferred AND confdeltype='a' AND confupdtype='a' AND confmatchtype='s'
    AND pg_get_constraintdef(oid)='FOREIGN KEY (membership_id, organization_id, user_id) REFERENCES organization_memberships(id, organization_id, user_id) DEFERRABLE') THEN
    RAISE EXCEPTION 'AI_USAGE_006_UNSUPPORTED_FK: inspect membership context constraint';
  END IF;
END $$;

-- Supports referential checks on membership deletion/update; no reporting index.
CREATE INDEX IF NOT EXISTS idx_ai_usage_membership ON ai_usage(membership_id)
  WHERE membership_id IS NOT NULL;
