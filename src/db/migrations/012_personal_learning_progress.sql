-- Personal practice only: separate from institutional submissions and grades.
CREATE TABLE IF NOT EXISTS personal_learning_activity_progress (
 account_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 version_id VARCHAR(64) NOT NULL REFERENCES published_content_versions(id) ON DELETE CASCADE,
 progress JSONB NOT NULL CHECK (jsonb_typeof(progress)='object'),
 PRIMARY KEY(account_id,version_id)
);
CREATE TABLE IF NOT EXISTS personal_learning_attempts (
 account_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 version_id VARCHAR(64) NOT NULL REFERENCES published_content_versions(id) ON DELETE CASCADE,
 event_id VARCHAR(64) NOT NULL CHECK(event_id ~ '^[A-Za-z0-9_-]{1,64}$'),
 attempt JSONB NOT NULL CHECK (jsonb_typeof(attempt)='object'),
 PRIMARY KEY(account_id,event_id)
);
ALTER TABLE personal_learning_activity_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_learning_activity_progress FORCE ROW LEVEL SECURITY;
ALTER TABLE personal_learning_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal_learning_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY personal_progress_account ON personal_learning_activity_progress
 USING (account_id = nullif(current_setting('app.current_account_id',true),''))
 WITH CHECK (account_id = nullif(current_setting('app.current_account_id',true),''));
CREATE POLICY personal_attempt_account ON personal_learning_attempts
 USING (account_id = nullif(current_setting('app.current_account_id',true),''))
 WITH CHECK (account_id = nullif(current_setting('app.current_account_id',true),''));
