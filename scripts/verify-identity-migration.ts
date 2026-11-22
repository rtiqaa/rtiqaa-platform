import pg from 'pg';
import { runIdentityMigrationVerification } from '../src/db/identityVerification.ts';

const connectionString = process.env.DIRECT_DATABASE_URL;
if (!connectionString) throw new Error('DIRECT_DATABASE_URL is required for identity verification');
const client = new pg.Client({
  connectionString,
  ssl: process.env.PGSSLMODE === 'require' || connectionString.includes('sslmode=require')
    ? { rejectUnauthorized: false }
    : undefined,
});
try {
  await client.connect();
  const report = await runIdentityMigrationVerification(client);
  for (const check of report.checks) console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name}: ${check.detail}`);
  if (!report.ok) {
    console.error('Identity migration verification failed. No repair was attempted.');
    process.exitCode = 1;
  }
} catch {
  console.error('Identity migration verification could not complete. No repair was attempted.');
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
