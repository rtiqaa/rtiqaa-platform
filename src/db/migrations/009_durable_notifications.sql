-- Durable notifications table for system alerts, announcements and workflow updates.
-- Supports multi-channel targeting (in-app, email, sms) and read status tracking.

CREATE TABLE IF NOT EXISTS notifications (
  id VARCHAR(64) NOT NULL,
  organization_id VARCHAR(64) NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  recipient_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_role VARCHAR(32) NULL,
  type VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  data JSONB NULL,
  channels JSONB NOT NULL DEFAULT '["IN_APP"]'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, id)
);

CREATE INDEX IF NOT EXISTS notifications_recipient_unread_idx
  ON notifications(organization_id, recipient_id, created_at DESC)
  WHERE is_read = false;

CREATE INDEX IF NOT EXISTS notifications_recipient_all_idx
  ON notifications(organization_id, recipient_id, created_at DESC);

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_notifications ON notifications
  USING (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''))
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''));
