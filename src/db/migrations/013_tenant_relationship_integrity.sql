-- Replace the legacy ID-only cascade with an organization-scoped reference.
-- NOT VALID avoids scanning legacy rows during rollout while enforcing the
-- relationship for every new or changed row. Validate only after the
-- read-only tenant relationship preflight reports zero mismatches.
--
-- The old ON DELETE CASCADE could delete a term belonging to tenant A when
-- tenant B deleted the academic year whose ID was incorrectly referenced.
ALTER TABLE terms
  DROP CONSTRAINT IF EXISTS terms_academic_year_id_fkey;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'terms'::regclass
      AND conname = 'fk_terms_academic_year_tenant'
  ) THEN
    ALTER TABLE terms
      ADD CONSTRAINT fk_terms_academic_year_tenant
      FOREIGN KEY (organization_id, academic_year_id)
      REFERENCES academic_years (organization_id, id)
      ON DELETE RESTRICT
      NOT VALID;
  END IF;
END $$;
