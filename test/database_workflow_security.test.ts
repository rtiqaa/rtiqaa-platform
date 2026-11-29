import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const preflight = fs.readFileSync('.github/workflows/production-identity-preflight.yml', 'utf8').replace(/\r\n/g, '\n');
const migration = fs.readFileSync('.github/workflows/production-identity-migration.yml', 'utf8').replace(/\r\n/g, '\n');
const ci = fs.readFileSync('.github/workflows/ci.yml', 'utf8').replace(/\r\n/g, '\n');

const resolveBashBinary = (): string => {
  if (process.platform === 'win32') {
    const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
    if (fs.existsSync(gitBash)) return gitBash;
    const gitUsrBash = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
    if (fs.existsSync(gitUsrBash)) return gitUsrBash;
  }
  return 'bash';
};

describe('Production database workflow security contract', () => {
  it('exposes production workflows only through manual dispatch', () => {
    for (const workflow of [preflight, migration]) {
      assert.match(workflow, /^on:\n  workflow_dispatch:/m);
      assert.doesNotMatch(workflow, /^  (push|pull_request|workflow_run|deployment):/m);
    }
  });

  it('uses the protected production Environment and least-privilege token permissions', () => {
    for (const workflow of [preflight, migration]) {
      assert.match(workflow, /environment: production/);
      assert.match(workflow, /^permissions:\n  contents: read$/m);
      assert.doesNotMatch(workflow, /contents: write|id-token: write|actions: write/);
    }
  });

  it('sources only the named Environment secret and never substitutes DATABASE_URL', () => {
    for (const workflow of [preflight, migration]) {
      assert.match(workflow, /DIRECT_DATABASE_URL: \$\{\{ secrets\.DIRECT_DATABASE_URL \}\}/);
      assert.doesNotMatch(workflow, /secrets\.DATABASE_URL/);
      assert.match(workflow, /env -u NODE_OPTIONS -u RUN_MIGRATIONS -u DATABASE_URL PGSSLMODE=require/);
    }
  });

  it('guards migration with an exact typed confirmation before the Environment job', () => {
    assert.match(migration, /MIGRATION_CONFIRMATION: \$\{\{ inputs\.confirmation \}\}/);
    assert.match(migration, /"\$MIGRATION_CONFIRMATION" != "MIGRATE_PRODUCTION_004"/);
    assert.ok(migration.indexOf('authorize-request:') < migration.indexOf('environment: production'));
    assert.ok(migration.indexOf('needs: authorize-request') < migration.indexOf('environment: production'));
  });

  it('runs attendance-notes preflight before the transactional runner and read-only verification after it', () => {
    const command = 'node node_modules/tsx/dist/cli.mjs scripts/preflight-attendance-notes.ts';
    const preflightPosition = migration.indexOf(command);
    const migrationPosition = migration.indexOf('node node_modules/tsx/dist/cli.mjs src/db/migrate.ts');
    const verificationPosition = migration.lastIndexOf(command);
    assert.ok(preflightPosition > 0 && preflightPosition < migrationPosition);
    assert.ok(migrationPosition < verificationPosition);
    assert.match(migration, /env -u NODE_OPTIONS -u DATABASE_URL RUN_MIGRATIONS=true PGSSLMODE=require/);
  });

  it('pins reviewed migration inputs and serializes production database operations', () => {
    for (const workflow of [preflight, migration]) {
      assert.match(workflow, /group: production-database-operations/);
      assert.match(workflow, /cancel-in-progress: false/);
      assert.match(workflow, /actions\/checkout@[a-f0-9]{40}/);
      assert.match(workflow, /actions\/setup-node@[a-f0-9]{40}/);
    }
    assert.match(migration, /sha256sum --check --strict --status/);
    assert.match(migration, /003_durable_identity\.sql/);
  });

  it('pins every local runtime input and bypasses mutable npm scripts when secrets are present', () => {
    for (const file of ['package.json', 'package-lock.json', 'tsconfig.json']) {
      assert.match(preflight, new RegExp(`[a-f0-9]{64}  ${file.replaceAll('.', '\\.')}`));
      assert.match(migration, new RegExp(`[a-f0-9]{64}  ${file.replaceAll('.', '\\.')}`));
    }
    for (const file of ['scripts/preflight-identity.ts', 'src/db/identityPreflight.ts']) {
      assert.match(preflight, new RegExp(`[a-f0-9]{64}  ${file.replaceAll('.', '\\.')}`));
    }
    for (const file of [
      'scripts/preflight-attendance-notes.ts',
      'src/db/identityPreflight.ts',
      'src/db/identityVerification.ts',
      'src/db/migrate.ts',
      'src/db/postgres.ts',
      'src/db/schema.sql',
      'src/db/migrations/001_initial_schema.sql',
      'src/db/migrations/002_universal_identity_and_sis.sql',
      'src/db/migrations/003_durable_identity.sql',
      'src/db/migrations/004_attendance_session_notes.sql',
    ]) {
      assert.match(migration, new RegExp(`[a-f0-9]{64}  ${file.replaceAll('.', '\\.')}`));
    }
    for (const workflow of [preflight, migration]) {
      assert.doesNotMatch(workflow, /npm run db:/);
      assert.match(workflow, /node node_modules\/tsx\/dist\/cli\.mjs/);
      assert.match(workflow, /env -u NODE_OPTIONS/);
    }
  });

  it('does not interpolate dispatch input directly into a shell command', () => {
    const runBlocks = [...migration.matchAll(/run: \|\n((?: {10}.*\n?)*)/g)].map((match) => match[1]).join('\n');
    assert.doesNotMatch(runBlocks, /\$\{\{\s*inputs\./);
  });

  it('keeps ordinary CI production-secret-free and uses isolated PostgreSQL', () => {
    assert.doesNotMatch(ci, /secrets\.DIRECT_DATABASE_URL|environment: production/);
    assert.match(ci, /RUN_MIGRATIONS=false npm run build/);
    assert.match(ci, /node scripts\/test-identity-postgres\.mjs/);
  });
});

// Run only the repository/checksum/file-set guard. No DB CLI is invoked and no
// process secrets are inherited by the fixture shell.
function verificationScript(workflow: string): string {
  const step = workflow.match(/      - name: Verify checked-out revision\n([\s\S]*?)(?=      - name:|$)/);
  assert.ok(step, 'Revision verification step must exist');
  const run = step[1].match(/        run: \|\n([\s\S]*)/);
  assert.ok(run, 'Revision verification must have a shell block');
  const script = run[1].replace(/^          /gm, '');
  assert.doesNotMatch(script, /DIRECT_DATABASE_URL|node_modules\/tsx|RUN_MIGRATIONS/);
  return script;
}

function withVerificationFixture(workflow: string, check: (directory: string, run: (sha?: string) => number | null, files: string[]) => void, includeUnreviewed = false) {
  const files = [...workflow.matchAll(/[a-f0-9]{64}  ([\w./-]+)/g)].map(match => match[1]);
  assert.ok(files.length > 0);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rtiqa-workflow-guard-'));
  const gitDirectory = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim();
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const script = verificationScript(workflow);
  try {
    for (const file of files) {
      const destination = path.join(directory, file);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(file, destination);
    }
    // Keep the workflow's reviewed SHA-256 values unchanged. Recomputing expected
    // hashes from the same copied bytes would make this test self-fulfilling and
    // would no longer prove that Production inputs are pinned.
    // The positive fixture contains only the reviewed manifest. A separate
    // negative test adds unreviewed migrations and proves Production is blocked.
    if (script.includes('migration_files=')) {
      const migrations = 'src/db/migrations';
      fs.mkdirSync(path.join(directory, migrations), { recursive: true });
      for (const entry of fs.readdirSync(migrations, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith('.sql') && (includeUnreviewed || files.includes(`${migrations}/${entry.name}`))) {
          const file = `${migrations}/${entry.name}`;
          fs.copyFileSync(file, path.join(directory, file));
        }
      }
    }
    const run = (sha = head) => {
      const env = {
        PATH: process.env.PATH,
        GIT_DIR: gitDirectory,
        GIT_WORK_TREE: process.cwd(),
        GITHUB_SHA: sha,
      };
      const result = spawnSync(resolveBashBinary(), ['--noprofile', '--norc', '-c', script], {
        cwd: directory,
        env,
        encoding: 'utf8',
        timeout: 10000,
      });
      if (result.error) throw result.error;
      if (result.status !== 0) {
        // Re-run only the secret-free revision/checksum guard with shell tracing
        // so a failed assertion identifies the exact failing command in CI logs.
        const diagnosticScript = script.replace(
          '| sha256sum --check --strict --status',
          '| sha256sum --check --strict',
        );
        const trace = spawnSync(resolveBashBinary(), ['--noprofile', '--norc', '-x', '-c', diagnosticScript], {
          cwd: directory, env, encoding: 'utf8', timeout: 10000,
        });
        console.error('[workflow fixture diagnostic]', {
          status: result.status,
          diagnosticStdout: trace.stdout,
          diagnosticStderr: trace.stderr,
          script: diagnosticScript,
        });
      }
      return result.status;
    };
    check(directory, run, files);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

describe('Executable production revision verification guards', () => {
  it('passes both complete reviewed manifests and their reviewed migration file set', () => {
    for (const workflow of [preflight, migration]) {
      withVerificationFixture(workflow, (_directory, run) => assert.equal(run(), 0));
    }
  });

  it('blocks the new attendance 005 from the unchanged Production workflow', () => {
    withVerificationFixture(migration, (_directory, run) => assert.equal(run(), 1), true);
  });


  it('rejects changed schema bytes and the unreviewed quiz 007 without repinning Production', () => {
    withVerificationFixture(migration, (directory, run) => {
      fs.appendFileSync(path.join(directory, 'src/db/schema.sql'), '\\n-- unreviewed fixture change\\n');
      assert.equal(run(), 1, 'Changed schema bytes are not a Production authorization');
    });
    withVerificationFixture(migration, (directory, run) => {
      fs.copyFileSync('src/db/migrations/007_online_assessments.sql', path.join(directory, 'src/db/migrations/007_online_assessments.sql'));
      assert.equal(run(), 1, '007 must remain outside the reviewed migration file set');
    });
  });

  it('rejects changed bytes in every pinned input, including the legacy 001 placeholder', () => {
    for (const workflow of [preflight, migration]) {
      withVerificationFixture(workflow, (directory, run, files) => {
        for (const file of files) {
          const destination = path.join(directory, file);
          const original = fs.readFileSync(destination);
          fs.appendFileSync(destination, '\nchanged fixture bytes\n');
          assert.equal(run(), 1, `Modified ${file} must be rejected`);
          fs.writeFileSync(destination, original);
        }
      });
    }
  });

  it('rejects a missing 001 placeholder instead of silently ignoring it', () => {
    withVerificationFixture(migration, (directory, run) => {
      fs.unlinkSync(path.join(directory, 'src/db/migrations/001_initial_schema.sql'));
      assert.equal(run(), 1);
    });
  });

  it('rejects unexpected SQL files even when all pinned checksums pass', () => {
    withVerificationFixture(migration, (directory, run) => {
      fs.writeFileSync(path.join(directory, 'src/db/migrations/004_unreviewed.sql'), '-- Fixture only\n');
      assert.equal(run(), 1);
    });
  });

  it('rejects a different checked-out SHA before permitting subsequent steps', () => {
    for (const workflow of [preflight, migration]) {
      withVerificationFixture(workflow, (_directory, run) => assert.equal(run('0'.repeat(40)), 1));
    }
  });
});
