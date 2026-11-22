import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('question bank migration tenant RLS context', () => {
  it('uses the canonical app.current_tenant_id context configured by withTenantClient', () => {
    const migrationPath = path.resolve(process.cwd(), 'src/db/migrations/008_question_bank.sql');
    const sql = fs.readFileSync(migrationPath, 'utf8');

    assert.match(sql, /current_setting\('app\.current_tenant_id', true\)/);
    assert.doesNotMatch(sql, /current_setting\('app\.current_organization_id', true\)/);
  });
});
