import pg from 'pg';
import { runIdentityMigrationPreflight } from '../src/db/identityPreflight.ts';

const connectionString = process.env.DIRECT_DATABASE_URL;
if (!connectionString) throw new Error('DIRECT_DATABASE_URL is required for identity preflight');
const client = new pg.Client({
  connectionString,
  ssl: process.env.PGSSLMODE === 'require' || connectionString.includes('sslmode=require')
    ? { rejectUnauthorized: false }
    : undefined,
});
try {
  await client.connect();
  const report = await runIdentityMigrationPreflight(client);
  for (const check of report.checks) console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name}: ${check.detail}`);
  if (!report.ok) {
    console.error('Identity migration preflight failed. Reconcile every FAIL item; migration 003 must not run.');
    process.exitCode = 1;
  }
} catch {
  console.error('Identity migration preflight could not complete. No changes were attempted.');
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
