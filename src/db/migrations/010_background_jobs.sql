-- Lightweight background job queue for async external dispatch (Email, SMS)
CREATE TABLE IF NOT EXISTS outbox_jobs (
  id VARCHAR(64) NOT NULL,
  type VARCHAR(64) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  last_error TEXT NULL,
  run_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS outbox_jobs_pending_idx
  ON outbox_jobs(run_at)
  WHERE status = 'PENDING';

-- This table does not store multi-tenant data (it's system-level dispatch queue)
-- We don't enable RLS here so the system worker can read/process everything

-- This queue is server-owned. Do not expose it through the Supabase Data API.
REVOKE ALL ON TABLE outbox_jobs FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE outbox_jobs FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE outbox_jobs FROM authenticated';
  END IF;
END
$$;
