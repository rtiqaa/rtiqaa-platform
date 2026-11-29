import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import ts from 'typescript';
import { certificateFixture } from './helpers/attendanceTlsFixture.ts';

const workflow = fs.readFileSync('.github/workflows/production-attendance-preflight.yml', 'utf8').replace(/\r\n/g, '\n');
const migration = fs.readFileSync('.github/workflows/production-identity-migration.yml', 'utf8').replace(/\r\n/g, '\n');
const cli = 'scripts/preflight-attendance-integrity.ts';
const module = 'src/db/attendanceIntegrityPreflight.ts';
const tlsHelper = 'scripts/attendance-preflight-tls.ts';
const files = [...workflow.matchAll(/([a-f0-9]{64})  ([\w./-]+)/g)].map(match => ({ hash: match[1], file: match[2] }));
const baseRevision = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' }).trim();
const source = (file: string) => ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

const step = (name: string): string => {
  const marker = `      - name: ${name}\n`;
  const start = workflow.indexOf(marker);
  assert.ok(start >= 0, `Missing step ${name}`);
  const next = workflow.indexOf('      - name:', start + marker.length);
  return workflow.slice(start, next < 0 ? undefined : next);
};

const shell = (name: string): string => {
  const block = step(name).match(/        run: \|\n((?: {10}.*\n?)*)/);
  assert.ok(block);
  return block[1].replace(/^          /gm, '');
};

const resolveBashBinary = (): string => {
  if (process.platform === 'win32') {
    const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
    if (fs.existsSync(gitBash)) return gitBash;
    const gitUsrBash = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
    if (fs.existsSync(gitUsrBash)) return gitUsrBash;
  }
  return 'bash';
};

const runShell = (script: string, directory: string, env: Record<string, string>) => {
  // No process secrets are inherited; tests execute guards or a stub node only.
  const result = spawnSync(resolveBashBinary(), ['--noprofile', '--norc', '-c', script], {
    cwd: directory, env: { PATH: process.env.PATH!, ...env }, encoding: 'utf8', timeout: 10000,
  });
  if (result.error) throw result.error;
  return result;
};

const fixture = (check: (directory: string, run: (sha?: string) => ReturnType<typeof runShell>) => void) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rtiqa-attendance-workflow-'));
  const gitDirectory = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim();
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  try {
    for (const { file } of files) {
      fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
      const raw = fs.readFileSync(file);
      const isText = !/\.(png|jpg|ico|pdf|woff)$/.test(file);
      const content = isText ? Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : raw;
      fs.writeFileSync(path.join(directory, file), content);
    }
    check(directory, (sha = head) => runShell(shell('Verify checked-out revision'), directory, { GIT_DIR: gitDirectory, GITHUB_SHA: sha }));
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
};

const sqlQueries = (file: string): string[] => {
  const queries: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'query') {
      const argument = node.arguments[0];
      assert.ok(argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)), 'SQL must be a reviewed static string');
      queries.push(argument.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source(file));
  return queries;
};

const secretStepFixture = (check: (directory: string, env: Record<string, string>) => void) => {
  const certificates = certificateFixture();
  const directory = certificates.directory;
  try {
    fs.writeFileSync(path.join(directory, 'node'), `#!/bin/bash
set -euo pipefail
[[ "$*" = "node_modules/tsx/dist/cli.mjs scripts/preflight-attendance-integrity.ts" ]]
[[ -z "\${NODE_OPTIONS+x}" && -z "\${NODE_PATH+x}" && -z "\${DATABASE_URL+x}" ]]
[[ -z "\${DATABASE_CA_CERT+x}" && -z "\${NODE_TLS_REJECT_UNAUTHORIZED+x}" ]]
[[ "$PGSSLMODE" = verify-full ]]
[[ "$PGOPTIONS" = '-c default_transaction_read_only=on -c statement_timeout=120000 -c lock_timeout=5000' ]]
[[ "$(stat -c %a "$NODE_EXTRA_CA_CERTS")" = 600 ]]
cmp -s "$NODE_EXTRA_CA_CERTS" "$RUNNER_TEMP/root.pem"
printf '%s' "$NODE_EXTRA_CA_CERTS" > "$RUNNER_TEMP/seen-ca-path"
printf 'reviewed-read-only-cli\\n'
if [[ -n "\${STUB_SIGNAL:-}" ]]; then kill -s "$STUB_SIGNAL" "$PPID"; fi
exit "\${STUB_EXIT:-0}"
`, { mode: 0o700 });
    check(directory, {
      PATH: `${directory}:${process.env.PATH}`, RUNNER_TEMP: directory,
      DIRECT_DATABASE_URL: 'postgresql://fixture:never-a-real-secret@invalid.example/no_database',
      DATABASE_CA_CERT: certificates.ca, NODE_OPTIONS: '--unreviewed-hook', NODE_PATH: '/unreviewed/modules',
      DATABASE_URL: 'unreviewed-database', NODE_TLS_REJECT_UNAUTHORIZED: '1', NODE_EXTRA_CA_CERTS: '/unreviewed-ca',
    });
  } finally { certificates.dispose(); }
}

describe('Production attendance read-only workflow security', () => {
  it('has exactly workflow_dispatch with no inputs or automatic triggers', () => {
    assert.equal(workflow.match(/^on:\n([\s\S]*?)\npermissions:/m)?.[1], '  workflow_dispatch:\n');
    assert.doesNotMatch(workflow, /^\s+(push|pull_request|schedule|workflow_call|workflow_run|deployment):/m);
  });

  it('gates the protected job on a secret-free main authorization job', () => {
    assert.match(workflow, /production-preflight:\n[\s\S]*?needs: authorize-ref/);
    const authorization = workflow.slice(workflow.indexOf('  authorize-ref:'), workflow.indexOf('  production-preflight:'));
    assert.match(authorization, /permissions: \{\}/);
    assert.doesNotMatch(authorization, /secrets\.|environment:|DIRECT_DATABASE_URL|checkout@/);
    assert.match(shell('Require main branch dispatch'), /"\$GITHUB_REF" != "refs\/heads\/main"/);
  });

  it('actually stops non-main refs before subsequent operations', () => {
    const script = `${shell('Require main branch dispatch')}\nprintf 'authorized-next-step\\n'\n`;
    for (const ref of ['refs/heads/feature/attendance-integrity', 'refs/heads/master', 'refs/tags/main', 'refs/pull/44/merge', '']) {
      const result = runShell(script, os.tmpdir(), { GITHUB_REF: ref });
      assert.equal(result.status, 1, ref);
      assert.doesNotMatch(result.stdout, /authorized-next-step/);
    }
    const main = runShell(script, os.tmpdir(), { GITHUB_REF: 'refs/heads/main' });
    assert.equal(main.status, 0);
    assert.match(main.stdout, /authorized-next-step/);
  });

  it('uses only read token permissions and the production Environment', () => {
    assert.match(workflow, /^permissions:\n  contents: read$/m);
    assert.match(workflow, /^    environment: production$/m);
    assert.doesNotMatch(workflow, /\b(write|read-all|write-all)\b|id-token:|actions:/);
    assert.equal([...workflow.matchAll(/^ +permissions:/gm)].length, 1); // Only the empty authorization override.
  });

  it('shares the existing Production database concurrency group without cancellation', () => {
    assert.match(workflow, /concurrency:\n      group: production-database-operations\n      cancel-in-progress: false/);
    assert.match(migration, /group: production-database-operations/);
  });

  it('pins actions and checks out the dispatched SHA without persisted credentials', () => {
    assert.match(workflow, /actions\/checkout@11d5960a326750d5838078e36cf38b85af677262/);
    assert.match(workflow, /actions\/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020/);
    assert.match(step('Checkout authorized revision'), /ref: \$\{\{ github\.sha \}\}/);
    assert.match(step('Checkout authorized revision'), /fetch-depth: 0\n          persist-credentials: false/);
    assert.match(shell('Verify checked-out revision'), /test "\$\(git rev-parse HEAD\)" = "\$GITHUB_SHA"/);
    // Use a reviewed main ancestor, allowing later squash/merge commits alike.
    assert.match(shell('Verify checked-out revision'), /git merge-base --is-ancestor 19fb5440471d92474ab30829e219a56b49e9aa57 HEAD/);
    assert.ok(workflow.indexOf('Verify checked-out revision') < workflow.indexOf('Install locked dependencies'));
  });

  it('protects every local runtime import and config with actual file hashes', () => {
    assert.deepEqual(files.map(item => item.file).sort(), ['package.json', 'package-lock.json', 'tsconfig.json', cli, module, tlsHelper].sort());
    for (const { file, hash } of files) {
      const raw = fs.readFileSync(file);
      const isText = !/\.(png|jpg|ico|pdf|woff)$/.test(file);
      const content = isText ? Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : raw;
      assert.equal(createHash('sha256').update(content).digest('hex'), hash, file);
    }
    const reviewed = new Set(files.map(item => item.file));
    const visited = new Set<string>();
    function imports(file: string) {
      if (visited.has(file)) return;
      visited.add(file);
      assert.ok(reviewed.has(file), `Unprotected runtime file ${file}`);
      for (const node of source(file).statements) {
        if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier) || node.importClause?.isTypeOnly) continue;
        const specifier = node.moduleSpecifier.text;
        if (specifier.startsWith('.')) imports(path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)));
        else assert.ok(['pg', 'node:fs', 'node:crypto', 'node:tls'].includes(specifier), specifier);
      }
    }
    imports(cli);
    assert.deepEqual([...visited].sort(), [cli, module, tlsHelper].sort());
    assert.match(shell('Verify checked-out revision'), /sha256sum --check --strict --status/);
  });

  it('executes the real manifest successfully with the reviewed inputs', () => {
    fixture((_directory, run) => assert.equal(run().status, 0));
  });

  it('rejects changed bytes or missing files for every protected input', () => {
    fixture((directory, run) => {
      for (const { file } of files) {
        const target = path.join(directory, file), original = fs.readFileSync(target);
        fs.appendFileSync(target, '\nUnreviewed fixture change\n');
        assert.equal(run().status, 1, `Changed ${file}`);
        fs.unlinkSync(target);
        assert.equal(run().status, 1, `Missing ${file}`);
        fs.writeFileSync(target, original);
      }
    });
  });

  it('rejects a different checked-out SHA', () => {
    fixture((_directory, run) => assert.equal(run('0'.repeat(40)).status, 1));
  });

  it('isolates connection and CA secrets to the final CLI step and disables dependency lifecycle scripts', () => {
    assert.equal([...workflow.matchAll(/secrets\./g)].length, 2);
    assert.match(step('Run read-only attendance integrity preflight'), /DIRECT_DATABASE_URL: \$\{\{ secrets\.DIRECT_DATABASE_URL \}\}/);
    assert.match(step('Run read-only attendance integrity preflight'), /DATABASE_CA_CERT: \$\{\{ secrets\.DATABASE_CA_CERT \}\}/);
    assert.doesNotMatch(workflow.slice(0, workflow.indexOf('      - name: Run read-only attendance integrity preflight')), /DIRECT_DATABASE_URL|secrets\./);
    assert.match(step('Install locked dependencies'), /run: npm ci --ignore-scripts --no-audit --no-fund/);
    assert.doesNotMatch(workflow, /npm run|npx /);
  });

  it('has exactly one Attendance CLI invocation with no migration or database writes', () => {
    assert.equal([...workflow.matchAll(/node node_modules\/tsx\/dist\/cli\.mjs/g)].length, 1);
    assert.match(shell('Run read-only attendance integrity preflight'), /node node_modules\/tsx\/dist\/cli\.mjs scripts\/preflight-attendance-integrity\.ts\s*$/);
    assert.doesNotMatch(workflow, /RUN_MIGRATIONS|migrate\.ts|db:migrate|005_attendance|--verify/);
    assert.doesNotMatch(workflow, /\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|psql)\b/i);
    assert.match(workflow, /default_transaction_read_only=on/);
    assert.match(workflow, /statement_timeout=120000/);
    assert.match(workflow, /lock_timeout=5000/);
  });

  it('CLI uses a read-only repeatable-read transaction with rollback, and every query is read-only', () => {
    assert.deepEqual(sqlQueries(cli), ['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', 'ROLLBACK']);
    const queries = sqlQueries(module);
    assert.equal(queries.length, 3);
    for (const query of queries) {
      assert.match(query.trim(), /^(WITH|SELECT)\b/);
      const executableSql = query.replace(/'(?:[^']|'')*'/g, "''");
      assert.doesNotMatch(executableSql, /\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|CALL|DO|COPY)\b/i);
    }
    assert.match(fs.readFileSync(cli, 'utf8'), /process\.env\.DIRECT_DATABASE_URL/);
    assert.doesNotMatch(fs.readFileSync(cli, 'utf8'), /migrate\.ts|RUN_MIGRATIONS|process\.env\.DATABASE_URL\b/);
  });

  it('secret step selects only the reviewed read-only CLI, clears injection variables and never logs the URL', () => {
    secretStepFixture((directory, env) => {
      const result = runShell(shell('Run read-only attendance integrity preflight'), directory, env);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, 'reviewed-read-only-cli\n');
      for (const sentinel of [env.DIRECT_DATABASE_URL, env.DATABASE_CA_CERT, 'BEGIN CERTIFICATE']) {
        assert.ok(!`${result.stdout}${result.stderr}`.includes(sentinel));
      }
      const caFile = fs.readFileSync(path.join(directory, 'seen-ca-path'), 'utf8');
      assert.ok(!fs.existsSync(caFile));
      const missing = runShell(shell('Run read-only attendance integrity preflight'), directory, { PATH: env.PATH });
      assert.equal(missing.status, 1);
      assert.doesNotMatch(missing.stdout, /reviewed-read-only-cli/);
    });
  });

  it('fails closed when the CA secret is absent without invoking preflight or creating a file', () => {
    secretStepFixture((directory, env) => {
      const { DATABASE_CA_CERT: _ca, ...withoutCa } = env;
      const result = runShell(shell('Run read-only attendance integrity preflight'), directory, withoutCa);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, 'Production CA certificate secret is not configured.\n');
      assert.equal(result.stderr, '');
      assert.ok(!fs.existsSync(path.join(directory, 'seen-ca-path')));
      assert.ok(!fs.readdirSync(directory).some(file => file.startsWith('attendance-preflight-ca.')));
    });
  });

  it('removes the restricted CA file and preserves the failing preflight exit status', () => {
    secretStepFixture((directory, env) => {
      const result = runShell(shell('Run read-only attendance integrity preflight'), directory, { ...env, STUB_EXIT: '17' });
      assert.equal(result.status, 17);
      assert.equal(result.stderr, '');
      const caFile = fs.readFileSync(path.join(directory, 'seen-ca-path'), 'utf8');
      assert.ok(!fs.existsSync(caFile));
      assert.ok(!fs.readdirSync(directory).some(file => file.startsWith('attendance-preflight-ca.')));
      assert.ok(!`${result.stdout}${result.stderr}`.includes(env.DATABASE_CA_CERT));
    });
  });

  it('rejects malformed CA without logging its content and cleans the file', () => {
    secretStepFixture((directory, env) => {
      const ca = '-----BEGIN CERTIFICATE-----\nprivate-fixture-sentinel\n-----END CERTIFICATE-----';
      const result = runShell(shell('Run read-only attendance integrity preflight'), directory, { ...env, DATABASE_CA_CERT: ca });
      assert.equal(result.status, 1);
      assert.equal(result.stdout, 'Production CA certificate is invalid.\n');
      assert.equal(result.stderr, '');
      assert.ok(!result.stdout.includes('private-fixture-sentinel'));
      assert.ok(!fs.existsSync(path.join(directory, 'seen-ca-path')));
      assert.ok(!fs.readdirSync(directory).some(file => file.startsWith('attendance-preflight-ca.')));
    });
  });

  it('accepts normal multiline PEM with CRLF line endings without exposing it', () => {
    secretStepFixture((directory, env) => {
      const ca = env.DATABASE_CA_CERT.replace(/\n/g, '\r\n');
      fs.writeFileSync(path.join(directory, 'root.pem'), ca);
      const result = runShell(shell('Run read-only attendance integrity preflight'), directory, { ...env, DATABASE_CA_CERT: ca });
      assert.equal(result.status, 0);
      assert.equal(result.stdout, 'reviewed-read-only-cli\n');
      assert.equal(result.stderr, '');
      assert.ok(!`${result.stdout}${result.stderr}`.includes(ca));
      const caFile = fs.readFileSync(path.join(directory, 'seen-ca-path'), 'utf8');
      assert.ok(!fs.existsSync(caFile));
    });
  });

  it('cleans the CA file when the workflow shell receives termination', () => {
    secretStepFixture((directory, env) => {
      const result = runShell(shell('Run read-only attendance integrity preflight'), directory, { ...env, STUB_SIGNAL: 'TERM' });
      assert.equal(result.status, 143);
      assert.equal(result.stderr, '');
      const caFile = fs.readFileSync(path.join(directory, 'seen-ca-path'), 'utf8');
      assert.ok(!fs.existsSync(caFile));
    });
  });

  it('does not log connection variables in either the workflow or CLI', () => {
    assert.doesNotMatch(workflow, /set -[a-z]*x|\b(printenv|env\s*$)\b/m);
    assert.doesNotMatch(workflow, /(?:echo|printf).*\$(?:\{)?DIRECT_DATABASE_URL/);
    assert.doesNotMatch(workflow, /rejectUnauthorized:\s*false|NODE_TLS_REJECT_UNAUTHORIZED=0/);
    assert.match(workflow, /printf '%s' "\$DATABASE_CA_CERT" > "\$ca_file"/);
    assert.match(workflow, /trap 'rm -f -- "\$ca_file"' EXIT/);
    const file = source(cli);
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText(file) === 'console') {
        for (const argument of node.arguments) assert.doesNotMatch(argument.getText(file), /connectionString|DIRECT_DATABASE_URL|process\.env|client/);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  });

  it('leaves migration 005 outside the existing Production migration allowlist', () => {
    assert.match(migration, /test "\$migration_files" = "001_initial_schema\.sql 002_universal_identity_and_sis\.sql 003_durable_identity\.sql 004_attendance_session_notes\.sql "/);
    assert.doesNotMatch(migration, /005_attendance_session_integrity/);
    const reviewed = execFileSync('git', ['show', `${baseRevision}:.github/workflows/production-identity-migration.yml`], { encoding: 'utf8' }).replace(/\r\n/g, '\n');
    // The imported repository's old baseline SHA was dangling. The governance PR
    // repairs only that ancestry guard to a verified ancestor; every other byte,
    // including the reviewed migration manifest, must remain unchanged.
    const normalizeBaseline = (content: string) => content.replace(
      /git merge-base --is-ancestor [a-f0-9]{40} HEAD/g,
      'git merge-base --is-ancestor <verified-main-ancestor> HEAD',
    );
    assert.match(migration, /git merge-base --is-ancestor 19fb5440471d92474ab30829e219a56b49e9aa57 HEAD/);
    assert.equal(normalizeBaseline(migration), normalizeBaseline(reviewed));
    assert.doesNotMatch(migration, /007_online_assessments/);
    assert.doesNotMatch(migration, /006_ai_usage_membership_context/);
  });
});
