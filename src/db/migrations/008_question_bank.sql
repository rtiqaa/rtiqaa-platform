-- Durable reusable question bank for online assessments.
-- This migration is committed for review/testing only; do not run against Production without approval.

CREATE TABLE IF NOT EXISTS question_bank_items (
  organization_id VARCHAR(64) NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id VARCHAR(64) NOT NULL,
  created_by VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind VARCHAR(32) NOT NULL CHECK (kind IN ('MCQ','TRUE_FALSE','SHORT_ANSWER')),
  prompt TEXT NOT NULL CHECK (char_length(btrim(prompt)) BETWEEN 1 AND 2000),
  points NUMERIC(8,2) NOT NULL CHECK (points > 0 AND points <= 9999.99),
  options JSONB NULL,
  answer_key JSONB NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  archived_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, id),
  CONSTRAINT question_bank_shape CHECK (
    (kind='MCQ' AND jsonb_typeof(options)='array' AND answer_key IS NOT NULL)
    OR (kind='TRUE_FALSE' AND options IS NULL AND jsonb_typeof(answer_key)='boolean')
    OR (kind='SHORT_ANSWER' AND options IS NULL AND answer_key IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS question_bank_items_active_idx
  ON question_bank_items(organization_id, updated_at DESC, id)
  WHERE archived_at IS NULL;

ALTER TABLE question_bank_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_bank_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS question_bank_tenant_isolation ON question_bank_items;
CREATE POLICY question_bank_tenant_isolation ON question_bank_items
  USING (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''))
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''));
