-- Global feature interest list. Stored only after explicit consent; no tenant membership is required.
-- Deliberately write-only from the application role: no public read or list endpoint exists.
-- Deployment requires explicit migration approval; NEVER run on production as part of CI.

CREATE TABLE IF NOT EXISTS global_feature_interest (
  feature_id VARCHAR(64) NOT NULL CHECK (feature_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  email VARCHAR(254) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (feature_id, email)
);

ALTER TABLE global_feature_interest ENABLE ROW LEVEL SECURITY;
ALTER TABLE global_feature_interest FORCE ROW LEVEL SECURITY;

CREATE POLICY feature_interest_insert_only ON global_feature_interest
  FOR INSERT WITH CHECK (true);

-- Select/update/delete intentionally have no RLS policy for public application sessions.
-- A separate privileged, audited release-notification workflow and consent withdrawal
-- must be implemented before automated emails can be offered.

-- Consent validation belongs to the server endpoint; deny direct Data API inserts
-- and reads through broad public-schema default privileges.
REVOKE ALL ON TABLE global_feature_interest FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE global_feature_interest FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE global_feature_interest FROM authenticated';
  END IF;
END
$$;
