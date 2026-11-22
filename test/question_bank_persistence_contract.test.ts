import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const migration = readFileSync(new URL('../src/db/migrations/008_question_bank.sql', import.meta.url), 'utf8');
const source = readFileSync(new URL('../server/platform/quiz/questionBankStore.ts', import.meta.url), 'utf8');

describe('question bank persistence security contract', () => {
  it('defines a tenant-scoped durable table with forced RLS', () => {
    assert.match(migration, /CREATE TABLE IF NOT EXISTS question_bank_items/i);
    assert.match(migration, /PRIMARY KEY \(organization_id, id\)/i);
    assert.match(migration, /ENABLE ROW LEVEL SECURITY/i);
    assert.match(migration, /FORCE ROW LEVEL SECURITY/i);
    assert.match(migration, /current_setting\('app\.current_tenant_id'/i);
  });

  it('keeps answer keys in staff persistence and uses tenant client context', () => {
    assert.match(source, /withTenantClient/);
    assert.match(source, /answer_key/);
    assert.match(source, /organization_id=\$1/);
  });

  it('uses optimistic revision checks for updates and archives', () => {
    assert.match(source, /assertQuestionBankRevision/);
    assert.match(source, /FOR UPDATE/i);
    assert.match(source, /revision=revision\+1/i);
  });

  it('imports by snapshot rather than linking a live bank row into a quiz', () => {
    assert.match(source, /snapshotQuestionBankItem/);
    assert.doesNotMatch(source, /question_bank_item_id\s+REFERENCES/i);
  });
});
