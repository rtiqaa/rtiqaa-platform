import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const workflow = fs.readFileSync('.github/workflows/production-attendance-migration-005.yml', 'utf8').replace(/\r\n/g, '\n');
const runner = fs.readFileSync('src/db/attendanceMigration005.ts', 'utf8').replace(/\r\n/g, '\n');
const cli = fs.readFileSync('scripts/migrate-attendance-integrity-005.ts', 'utf8').replace(/\r\n/g, '\n');

function step(name: string) {
  const marker = `      - name: ${name}\n`;
  const start = workflow.indexOf(marker);
  assert.ok(start >= 0, `missing step ${name}`);
  const next = workflow.indexOf('\n      - name: ', start + marker.length);
  return workflow.slice(start, next < 0 ? workflow.length : next);
}

const resolveBashBinary = (): string => {
  if (process.platform === 'win32') {
    const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
    if (fs.existsSync(gitBash)) return gitBash;
    const gitUsrBash = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
    if (fs.existsSync(gitUsrBash)) return gitUsrBash;
  }
  return 'bash';
};

function runAuthorization(env: Record<string, string>) {
  const source = step('Require main and exact reviewed revision');
  const block = source.match(/        run: \|\n((?:          .*\n?)*)/)?.[1];
  assert.ok(block);
  const script = block.split('\n').map(line => line.startsWith('          ') ? line.slice(10) : line).join('\n');
  return spawnSync(resolveBashBinary(), ['-c', script], { env: { ...process.env, ...env }, encoding: 'utf8' });
}

describe('Production attendance migration 005 workflow security contract', () => {
  it('is manual-only, main-only and bound to an exact reviewed SHA', () => {
    assert.match(workflow, /on:\n  workflow_dispatch:/);
    assert.doesNotMatch(workflow, /\n  (?:push|pull_request|schedule|workflow_run):/);
    assert.match(workflow, /MIGRATE_PRODUCTION_005/);
    assert.match(workflow, /type: choice[\s\S]*default: PRE_MIGRATION_VERIFY[\s\S]*PRE_MIGRATION_VERIFY[\s\S]*APPLY_MIGRATION_005/);
    assert.match(workflow, /AUTHORIZED_SHA.*GITHUB_SHA/);
    assert.match(workflow, /\[0-9a-f\]\{40\}/);
    assert.doesNotMatch(workflow, /"\$\{\{\s*inputs\./);

    const sha = 'a'.repeat(40);
    const base = { GITHUB_REF: 'refs/heads/main', GITHUB_SHA: sha, AUTHORIZED_SHA: sha };
    assert.equal(runAuthorization({ ...base, GITHUB_REF: 'refs/heads/feature/test', ROLLOUT_OPERATION: 'PRE_MIGRATION_VERIFY', MIGRATION_CONFIRMATION: 'VERIFY_PRODUCTION_005' }).status, 1);
    assert.equal(runAuthorization({ ...base, ROLLOUT_OPERATION: 'PRE_MIGRATION_VERIFY', MIGRATION_CONFIRMATION: 'WRONG' }).status, 1);
    assert.equal(runAuthorization({ ...base, ROLLOUT_OPERATION: 'PRE_MIGRATION_VERIFY', MIGRATION_CONFIRMATION: 'MIGRATE_PRODUCTION_005' }).status, 1);
    assert.equal(runAuthorization({ ...base, ROLLOUT_OPERATION: 'APPLY_MIGRATION_005', MIGRATION_CONFIRMATION: 'VERIFY_PRODUCTION_005' }).status, 1);
    assert.equal(runAuthorization({ ...base, ROLLOUT_OPERATION: 'UNKNOWN', MIGRATION_CONFIRMATION: 'VERIFY_PRODUCTION_005' }).status, 1);
    assert.equal(runAuthorization({ ...base, AUTHORIZED_SHA: 'b'.repeat(40), ROLLOUT_OPERATION: 'PRE_MIGRATION_VERIFY', MIGRATION_CONFIRMATION: 'VERIFY_PRODUCTION_005' }).status, 1);
    assert.equal(runAuthorization({ ...base, ROLLOUT_OPERATION: 'PRE_MIGRATION_VERIFY', MIGRATION_CONFIRMATION: 'VERIFY_PRODUCTION_005' }).status, 0);
    assert.equal(runAuthorization({ ...base, ROLLOUT_OPERATION: 'APPLY_MIGRATION_005', MIGRATION_CONFIRMATION: 'MIGRATE_PRODUCTION_005' }).status, 0);
  });

  it('separates read-only PRE-MIGRATION VERIFY from the gated APPLY job', () => {
    assert.match(workflow, /pre-migration-verify:[\s\S]*name: PRE-MIGRATION VERIFY — read only/);
    assert.match(workflow, /apply-migration-005:[\s\S]*needs: pre-migration-verify/);
    assert.match(workflow, /apply-migration-005:[\s\S]*if: \$\{\{ inputs\.operation == 'APPLY_MIGRATION_005' \}\}/);
    assert.match(step('Run PRE-MIGRATION VERIFY without writes'), /default_transaction_read_only=on[\s\S]*--pre-verify/);
    assert.doesNotMatch(step('Run PRE-MIGRATION VERIFY without writes'), /--apply|RUN_MIGRATIONS=true|src\/db\/migrate\.ts/);
    assert.match(step('Apply only migration 005 and verify postconditions'), /--apply[\s\S]*--post-verify/);
    assert.equal([...workflow.matchAll(/^    environment: production$/gm)].length, 2);
    assert.match(workflow, /group: production-database-operations[\s\S]*cancel-in-progress: false/);
  });

  it('pins the exact 005 runtime and never invokes the general migration runner', () => {
    for (const file of [
      'src/db/migrations/005_attendance_session_integrity.sql',
      'scripts/migrate-attendance-integrity-005.ts',
      'scripts/attendance-preflight-tls.ts',
      'src/db/attendanceIntegrityPreflight.ts',
      'src/db/attendanceMigration005.ts',
    ]) assert.match(workflow, new RegExp(`[0-9a-f]{64}  ${file.replaceAll('.', '\\.')}`));
    assert.doesNotMatch(workflow, /src\/db\/migrate\.ts|RUN_MIGRATIONS=true|db:migrate/);
    assert.match(cli, /005_attendance_session_integrity\.sql/);
    assert.doesNotMatch(cli, /readdir|glob|006_|migrations\/\$\{/);
    assert.match(cli, /expectedMigrationSha256/);

    const manifests = [...workflow.matchAll(/'([0-9a-f]{64})  ([^']+)'/g)];
    assert.equal(manifests.length, 16);
    for (const match of manifests) {
      const raw = fs.readFileSync(match[2]);
      const isText = !/\.(png|jpg|ico|pdf|woff)$/.test(match[2]);
      const content = isText ? Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : raw;
      const actual = createHash('sha256').update(content).digest('hex');
      assert.equal(match[1], actual, match[2]);
    }
  });

  it('keeps secrets scoped, verified TLS enabled and temporary CA files cleaned', () => {
    assert.equal([...workflow.matchAll(/^          DIRECT_DATABASE_URL: \$\{\{ secrets\.DIRECT_DATABASE_URL \}\}$/gm)].length, 2);
    assert.equal([...workflow.matchAll(/^          DATABASE_CA_CERT: \$\{\{ secrets\.DATABASE_CA_CERT \}\}$/gm)].length, 2);
    assert.doesNotMatch(workflow, /rejectUnauthorized:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*0|PGSSLMODE=(?:require|disable)/);
    assert.equal([...workflow.matchAll(/PGSSLMODE=verify-full/g)].length, 3);
    assert.equal([...workflow.matchAll(/trap 'rm -f -- "\$ca_file"' EXIT/g)].length, 2);
    assert.doesNotMatch(workflow, /(?:echo|printf).*\$(?:\{)?DIRECT_DATABASE_URL/);
    assert.match(workflow, /printf '%s' "\$DATABASE_CA_CERT" > "\$ca_file"/);
    assert.match(cli, /createAttendancePreflightClient\(connectionString\)/);
  });

  it('rechecks GO criteria under the migration transaction and fails closed', () => {
    assert.match(runner, /BEGIN[\s\S]*pg_advisory_xact_lock[\s\S]*attendanceMigration005Precheck[\s\S]*client\.query\(migrationSql\)/);
    assert.match(runner, /lock_timeout = '5s'/);
    assert.match(runner, /statement_timeout = '5min'/);
    assert.match(runner, /ROLLBACK/);
    assert.match(runner, /ATTENDANCE_005_ROLLOUT_FAILED/);
    assert.match(runner, /COMMIT_OUTCOME_UNKNOWN/);
    assert.match(runner, /ambiguousRecords/);
    assert.match(runner, /duplicateSessionStudents/);
    assert.match(runner, /invalidSessionReferences/);
  });
});
