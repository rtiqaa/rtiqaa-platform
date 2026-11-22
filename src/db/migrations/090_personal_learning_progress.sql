-- Account-owned progress for independent learners; no organization membership required.
-- This migration must be applied in a controlled non-production environment first.
CREATE TABLE IF NOT EXISTS personal_learning_progress (
  account_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_version_id VARCHAR(64) NOT NULL REFERENCES published_content_versions(id) ON DELETE CASCADE,
  status VARCHAR(24) NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  completed_at TIMESTAMPTZ NULL,
  PRIMARY KEY (account_id, content_version_id),
  CONSTRAINT progress_completion_consistency CHECK (
    (status = 'COMPLETED' AND completed_at IS NOT NULL)
    OR (status = 'IN_PROGRESS' AND completed_at IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_personal_learning_progress_account_updated
  ON personal_learning_progress(account_id, updated_at DESC);

ALTER TABLE personal_learning_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_learning_progress FORCE ROW LEVEL SECURITY;
CREATE POLICY account_isolation_personal_learning_progress ON personal_learning_progress
  USING (account_id = NULLIF(current_setting('app.current_account_id', true), ''))
  WITH CHECK (account_id = NULLIF(current_setting('app.current_account_id', true), ''));
