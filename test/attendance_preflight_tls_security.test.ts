import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflow = fs.readFileSync('.github/workflows/production-attendance-preflight.yml', 'utf8').replace(/\r\n/g, '\n');
const cli = fs.readFileSync('scripts/preflight-attendance-integrity.ts', 'utf8');
const tls = fs.readFileSync('scripts/attendance-preflight-tls.ts', 'utf8');

describe('Production attendance preflight verified TLS contract', () => {
  it('sources the database CA only in the final protected preflight step and requires it there', () => {
    const marker = '      - name: Run read-only attendance integrity preflight\n';
    const start = workflow.indexOf(marker);
    assert.ok(start >= 0);
    const before = workflow.slice(0, start);
    const finalStep = workflow.slice(start);

    assert.doesNotMatch(before, /DATABASE_CA_CERT|secrets(?:\.|\[['"]DATABASE_CA_CERT['"]\])/);
    assert.match(finalStep, /DATABASE_CA_CERT:\s*\$\{\{\s*secrets(?:\.DATABASE_CA_CERT|\[['"]DATABASE_CA_CERT['"]\])\s*\}\}/);
    assert.match(finalStep, /-z "\$\{DATABASE_CA_CERT:-\}"/);
    assert.equal([...workflow.matchAll(/^\s+DATABASE_CA_CERT:/gm)].length, 1);
  });

  it('uses the supplied CA with server verification and never disables TLS verification', () => {
    assert.match(cli, /createAttendancePreflightClient\(connectionString\)/);
    assert.match(tls, /process\.env\.NODE_EXTRA_CA_CERTS/);
    assert.match(tls, /getCACertificates\('extra'\)/);
    assert.match(tls, /ca:\s*certificates/);
    assert.match(tls, /rejectUnauthorized:\s*true/);
    assert.doesNotMatch(`${cli}\n${tls}\n${workflow}`, /rejectUnauthorized:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*0/);
    assert.match(cli, /safeAttendancePreflightDiagnostic\(error\)/);
  });

  it('rejects unsafe URL TLS overrides and removes accepted modes before applying the CA policy', () => {
    assert.match(tls, /key\.toLowerCase\(\)\.startsWith\('ssl'\)/);
    assert.match(tls, /key\.toLowerCase\(\)\s*===\s*'uselibpqcompat'/);
    assert.match(tls, /searchParams\.delete\('sslmode'\)/);
    assert.match(tls, /searchParams\.delete\('ssl'\)/);
    assert.match(tls, /connectionString:\s*url\.toString\(\)/);
    assert.match(tls, /ssl\.rejectUnauthorized\s*!==\s*true/);
  });

  it('keeps the database session read-only and the workflow migration-free', () => {
    assert.match(workflow, /default_transaction_read_only=on/);
    assert.match(cli, /BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
    assert.match(cli, /ROLLBACK/);
    assert.doesNotMatch(workflow, /005_attendance_session_integrity|RUN_MIGRATIONS|db:migrate/);
  });
});
