import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FEATURE_INTEREST_ELIGIBLE_IDS, parseFeatureInterest, saveFeatureInterest } from '../server/platform/featureInterest.ts';
import { FEATURE_REGISTRY } from '../src/platform/registry/FeatureRegistry.ts';

describe('Public feature interest opt-in', () => {
  it('rejects absent consent, invalid emails and invalid feature keys', () => {
    assert.equal(parseFeatureInterest({ featureId: 'challenges', email: 'a@example.org' }), null);
    assert.equal(parseFeatureInterest({ featureId: 'challenges', email: 'a@example.org', consent: false }), null);
    assert.equal(parseFeatureInterest({ featureId: '../users', email: 'a@example.org', consent: true }), null);
    assert.equal(parseFeatureInterest({ featureId: 'challenges', email: 'not-an-email', consent: true }), null);
    assert.equal(parseFeatureInterest({ featureId: 'challenges', email: `${'x'.repeat(251)}@test.com`, consent: true }), null);
  });

  it('accepts only genuinely planned registry features, not arbitrary or live service slugs', () => {
    const planned = FEATURE_REGISTRY.filter((feature) => feature.status === 'PLANNED').map((feature) => feature.id).sort();
    assert.deepEqual([...FEATURE_INTEREST_ELIGIBLE_IDS].sort(), planned);
    assert.deepEqual(parseFeatureInterest({ featureId: 'offline-learning', email: 'a@example.org', consent: true }),
      { featureId: 'offline-learning', email: 'a@example.org' });
    for (const featureId of ['dashboard', 'catalog', 'fake-feature', 'admin']) {
      assert.equal(parseFeatureInterest({ featureId, email: 'a@example.org', consent: true }), null);
    }
  });

  it('normalizes valid email and feature input', () => {
    assert.deepEqual(
      parseFeatureInterest({ featureId: 'challenges', email: '  USER@Example.ORG  ', consent: true }),
      { featureId: 'challenges', email: 'user@example.org' },
    );
  });

  it('inserts only with parameterized SQL and returns true persistence state', async () => {
    let values: unknown[] = [];
    let sql = '';
    const created = await saveFeatureInterest(
      { featureId: 'challenges', email: 'a@example.org' },
      (statement, parameters) => {
        sql = statement;
        values = parameters;
        return Promise.resolve({ rowCount: 1 });
      },
    );
    assert.equal(created, 'CREATED');
    assert.deepEqual(values, ['challenges', 'a@example.org']);
    assert.match(sql, /INSERT INTO global_feature_interest/);
    assert.match(sql, /VALUES \(\$1, \$2\)/);
    assert.match(sql, /ON CONFLICT DO NOTHING/);
    assert.doesNotMatch(sql, /ON CONFLICT \(/, 'an explicit conflict arbiter would require SELECT on the write-only table');
    const duplicate = await saveFeatureInterest(
      { featureId: 'challenges', email: 'a@example.org' },
      () => Promise.resolve({ rowCount: 0 }),
    );
    assert.equal(duplicate, 'ALREADY_REGISTERED');
  });

  it('remains behind a public rate limiter, before identity middleware', () => {
    const server = readFileSync('server.ts', 'utf8');
    assert.match(server, /app\.post\('\/api\/v1\/feature-interest', formRateLimiter, submitFeatureInterest\)/);
    assert.ok(server.indexOf("app.post('/api/v1/feature-interest'") < server.indexOf("app.use('/api/v1', platformApiRouter)"));
  });

  it('does not display an interest form for preview-only features', () => {
    const directory = readFileSync('src/platform/components/GlobalServiceDirectory.tsx', 'utf8');
    assert.match(directory, /feature\.status === 'PLANNED' && <FeatureInterestForm/);
  });

  it('requires a controlled migration and never exposes a public list endpoint', () => {
    const migration = readFileSync('src/db/migrations/092_global_feature_interest.sql', 'utf8');
    const service = readFileSync('server/platform/featureInterest.ts', 'utf8');
    assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
    assert.match(migration, /FORCE ROW LEVEL SECURITY/);
    assert.match(migration, /FOR INSERT WITH CHECK \(true\)/);
    assert.doesNotMatch(migration, /FOR SELECT/);
    assert.doesNotMatch(service, /res\.json\(.*email/);
    assert.match(service, /FEATURE_INTEREST_STORAGE_UNAVAILABLE/);
    assert.match(service, /status: 'INTEREST_RECORDED'/);
    assert.doesNotMatch(service, /status === 'CREATED' \? 201 : 200/);
  });
});
