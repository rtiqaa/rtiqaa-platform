-- Migration 003: durable universal identity and serverless-safe auth primitives.
-- Run only through src/db/migrate.ts, after the read-only identity preflight.
-- The runner wraps this entire file and the migration marker in one transaction.

ALTER TABLE users ALTER COLUMN organization_id DROP NOT NULL;

-- A universal user may outlive its original/default organization. Preserve the
-- identity and memberships in other organizations when that organization dies.
DO $$
DECLARE
  fk record;
  has_set_null_fk boolean := false;
BEGIN
  FOR fk IN
    SELECT constraint_row.conname, constraint_row.confdeltype,
           constraint_row.confrelid = 'organizations'::regclass AS targets_organizations
    FROM pg_constraint constraint_row
    JOIN pg_attribute attribute_row
      ON attribute_row.attrelid = constraint_row.conrelid
     AND attribute_row.attnum = ANY (constraint_row.conkey)
    WHERE constraint_row.conrelid = 'users'::regclass
      AND constraint_row.contype = 'f'
      AND attribute_row.attname = 'organization_id'
  LOOP
    IF fk.targets_organizations AND fk.confdeltype = 'n' THEN
      has_set_null_fk := true;
    ELSE
      EXECUTE format('ALTER TABLE users DROP CONSTRAINT %I', fk.conname);
    END IF;
  END LOOP;
  IF NOT has_set_null_fk THEN
    ALTER TABLE users
      ADD CONSTRAINT users_organization_id_fkey
      FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE SET NULL;
  END IF;
END $$;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK
  (role IN ('SUPER_ADMIN','ORG_ADMIN','TEACHER','STUDENT','PARENT','GUEST','PENDING'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS timezone VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_version INTEGER NOT NULL DEFAULT 0;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_google_id_nonempty_check;
ALTER TABLE users ADD CONSTRAINT users_google_id_nonempty_check
  CHECK (google_id IS NULL OR btrim(google_id) <> '');
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_normalized_email
  ON users (lower(btrim(email)));
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_google_identity
  ON users (btrim(google_id)) WHERE google_id IS NOT NULL AND btrim(google_id) <> '';

ALTER TABLE organization_memberships
  DROP CONSTRAINT IF EXISTS organization_memberships_status_check;
ALTER TABLE organization_memberships
  ADD CONSTRAINT organization_memberships_status_check CHECK
  (status IN ('ACTIVE','PENDING','PENDING_APPROVAL','INVITED','SUSPENDED','REVOKED'));

-- Salted verifiers remain authoritative. The lookup hash only narrows queries
-- for newly issued high-entropy tokens; NULL supports outstanding pre-003 links.
ALTER TABLE password_reset_tokens
  ADD COLUMN IF NOT EXISTS token_lookup_hash VARCHAR(64);
ALTER TABLE email_verification_tokens
  ADD COLUMN IF NOT EXISTS token_lookup_hash VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uq_password_reset_token_lookup
  ON password_reset_tokens (token_lookup_hash) WHERE token_lookup_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_email_verification_token_lookup
  ON email_verification_tokens (token_lookup_hash) WHERE token_lookup_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS oauth_states (
  id VARCHAR(64) PRIMARY KEY,
  flow_id VARCHAR(64) UNIQUE NOT NULL,
  state_hash VARCHAR(64) UNIQUE NOT NULL,
  tenant_slug VARCHAR(128),
  trusted_origin TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry
  ON oauth_states (expires_at);
ALTER TABLE oauth_states ENABLE ROW LEVEL SECURITY;

-- RLS policies/grants are deliberately unchanged. The production owner role
-- can bypass ordinary RLS; application queries retain explicit tenant predicates.
-- A non-owner runtime role is a separate deployment-hardening task.
