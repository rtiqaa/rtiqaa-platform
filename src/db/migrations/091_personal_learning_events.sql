-- Account-owned practice attempts for independent learners.
-- This migration must be applied in a controlled non-production environment first.
CREATE TABLE IF NOT EXISTS personal_learning_events (
  account_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id VARCHAR(64) NOT NULL,
  content_version_id VARCHAR(64) NOT NULL REFERENCES published_content_versions(id) ON DELETE CASCADE,
  answer_id VARCHAR(64) NOT NULL,
  correct BOOLEAN NOT NULL,
  feedback TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_personal_learning_events_account_version
  ON personal_learning_events(account_id, content_version_id);

ALTER TABLE personal_learning_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_learning_events FORCE ROW LEVEL SECURITY;

CREATE POLICY account_isolation_personal_learning_events ON personal_learning_events
  USING (account_id = NULLIF(current_setting('app.current_account_id', true), ''))
  WITH CHECK (account_id = NULLIF(current_setting('app.current_account_id', true), ''));
