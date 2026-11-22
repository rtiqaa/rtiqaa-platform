import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('question bank RLS repair script', () => {
  it('requires a dedicated repair script using the canonical tenant context', () => {
    const repairPath = path.resolve(process.cwd(), 'src/db/repairs/question_bank_rls_tenant_context.sql');
    assert.equal(fs.existsSync(repairPath), true);
    const sql = fs.readFileSync(repairPath, 'utf8');
    assert.match(sql, /DROP POLICY IF EXISTS question_bank_tenant_isolation ON question_bank_items/);
    assert.match(sql, /CREATE POLICY question_bank_tenant_isolation ON question_bank_items/);
    assert.match(sql, /current_setting\('app\.current_tenant_id', true\)/);
    assert.doesNotMatch(sql, /current_setting\('app\.current_organization_id', true\)/);
    assert.doesNotMatch(sql, /CREATE\s+TABLE/i);
  });
});
