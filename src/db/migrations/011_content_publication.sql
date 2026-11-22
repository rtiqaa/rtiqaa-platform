-- Migration 011: Public Learning Catalog & Content Publication Engine (PK05-B)
-- Establishes durable tables for public licensed educational content, versions, rights, and reviews.

CREATE TABLE IF NOT EXISTS published_content_items (
  id VARCHAR(64) PRIMARY KEY,
  owner_account_id VARCHAR(64) NOT NULL,
  source_scope VARCHAR(32) NOT NULL DEFAULT 'PERSONAL' CHECK (source_scope IN ('PERSONAL', 'ORGANIZATION')),
  organization_id VARCHAR(64) NULL,
  kind VARCHAR(32) NOT NULL DEFAULT 'TEXT',
  current_published_version INTEGER NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'RETIRED', 'REVOKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT personal_content_no_org CHECK (source_scope <> 'PERSONAL' OR organization_id IS NULL)
);

CREATE TABLE IF NOT EXISTS content_rights (
  id VARCHAR(64) PRIMARY KEY,
  content_item_id VARCHAR(64) NOT NULL REFERENCES published_content_items(id) ON DELETE CASCADE,
  owner_account_id VARCHAR(64) NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  review_state VARCHAR(32) NOT NULL DEFAULT 'PENDING' CHECK (review_state IN ('PENDING', 'VERIFIED', 'REJECTED')),
  evidence_verified BOOLEAN NOT NULL DEFAULT FALSE,
  allowed_market_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  valid_until TIMESTAMPTZ NULL,
  license_type VARCHAR(64) NOT NULL DEFAULT 'CC_BY_4_0',
  attribution TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS published_content_versions (
  id VARCHAR(64) PRIMARY KEY,
  content_item_id VARCHAR(64) NOT NULL REFERENCES published_content_items(id) ON DELETE CASCADE,
  rights_id VARCHAR(64) NOT NULL REFERENCES content_rights(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  locale VARCHAR(35) NOT NULL DEFAULT 'ar',
  title VARCHAR(255) NOT NULL,
  summary TEXT NULL,
  body TEXT NOT NULL,
  asset_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  visibility VARCHAR(32) NOT NULL DEFAULT 'PRIVATE' CHECK (visibility IN ('PRIVATE', 'IN_REVIEW', 'PLATFORM_PUBLIC')),
  state VARCHAR(32) NOT NULL DEFAULT 'DRAFT' CHECK (state IN ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'RETIRED', 'REVOKED')),
  published_at TIMESTAMPTZ NULL,
  published_by VARCHAR(64) NULL,
  revoked_at TIMESTAMPTZ NULL,
  revoked_by VARCHAR(64) NULL,
  revocation_reason TEXT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT content_version_unique UNIQUE (content_item_id, version)
);

CREATE TABLE IF NOT EXISTS content_publication_reviews (
  id VARCHAR(64) PRIMARY KEY,
  content_version_id VARCHAR(64) NOT NULL REFERENCES published_content_versions(id) ON DELETE CASCADE,
  content_revision INTEGER NOT NULL CHECK (content_revision > 0),
  approved_content_version INTEGER NOT NULL CHECK (approved_content_version > 0),
  rights_id VARCHAR(64) NOT NULL REFERENCES content_rights(id) ON DELETE RESTRICT,
  rights_version INTEGER NOT NULL CHECK (rights_version > 0),
  intended_visibility VARCHAR(32) NOT NULL DEFAULT 'PLATFORM_PUBLIC' CHECK (intended_visibility IN ('PLATFORM_PUBLIC', 'PRIVATE')),
  verdict VARCHAR(32) NOT NULL CHECK (verdict IN ('APPROVED', 'REJECTED')),
  reviewer_account_id VARCHAR(64) NOT NULL,
  review_notes TEXT NULL,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_published_versions_catalog
  ON published_content_versions(visibility, state, locale)
  WHERE visibility = 'PLATFORM_PUBLIC' AND state = 'PUBLISHED';

CREATE INDEX IF NOT EXISTS idx_published_items_owner
  ON published_content_items(owner_account_id);

CREATE INDEX IF NOT EXISTS idx_published_versions_item
  ON published_content_versions(content_item_id);

CREATE INDEX IF NOT EXISTS idx_content_rights_item
  ON content_rights(content_item_id);

CREATE INDEX IF NOT EXISTS idx_content_rights_owner
  ON content_rights(owner_account_id);

CREATE INDEX IF NOT EXISTS idx_content_reviews_ver
  ON content_publication_reviews(content_version_id);

-- Publication and rights records are read and written through the server API.
-- Prevent the broad default grants on public-schema tables from exposing them via Data API.
REVOKE ALL ON TABLE
  published_content_items,
  content_rights,
  published_content_versions,
  content_publication_reviews
FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE published_content_items, content_rights, published_content_versions, content_publication_reviews FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE published_content_items, content_rights, published_content_versions, content_publication_reviews FROM authenticated';
  END IF;
END
$$;
