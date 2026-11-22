-- Repair the question bank tenant RLS context without recreating its table or data.
-- Production execution remains a separate explicit operation.

DROP POLICY IF EXISTS question_bank_tenant_isolation ON question_bank_items;

CREATE POLICY question_bank_tenant_isolation ON question_bank_items
  USING (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''))
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_tenant_id', true), ''));
