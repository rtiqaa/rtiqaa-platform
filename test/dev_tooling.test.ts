import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const runNodeScript = (path: string, args: string[] = []) =>
  spawnSync(process.execPath, [path, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env },
  });

describe('development bootstrap tooling', () => {
  it('exposes stable npm entrypoints for setup, doctor, and check', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

    assert.strictEqual(pkg.scripts?.setup, 'node scripts/dev/setup.mjs');
    assert.strictEqual(pkg.scripts?.doctor, 'node scripts/dev/doctor.mjs');
    assert.strictEqual(pkg.scripts?.check, 'node scripts/dev/check.mjs');
  });

  it('pins npm consistently across CI and both Docker stages', () => {
    const npmVersion = readFileSync('.npm-version', 'utf8').trim();
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
    const dockerfile = readFileSync('Dockerfile', 'utf8');

    assert.strictEqual(npmVersion, '11.9.0');
    assert.match(ci, /npm install --global \\\"npm@\\$\\(cat \.npm-version\\)\\\"/);
    assert.match(ci, /test \\\"\\$\\(npm --version\\)\\\" = \\\"\\$\\(cat \.npm-version\\)\\\"/);
    assert.equal((dockerfile.match(/npm install --global \\\"npm@\\$\\(cat \.npm-version\\)\\\"/g) ?? []).length, 2);
  });

  it('doctor reports the runtime versions required by the repository', () => {
    const result = runNodeScript('scripts/dev/doctor.mjs', ['--json']);

    assert.match(result.stdout, /"requiredNode"\s*:\s*"22\.23\.3"/);
    assert.match(result.stdout, /"requiredNpm"\s*:\s*"11\.9\.0"/);
    assert.match(result.stdout, /"actualNode"/);
    assert.match(result.stdout, /"actualNpm"/);
  });

  it('setup dry-run is deterministic and never runs migrations', () => {
    const result = runNodeScript('scripts/dev/setup.mjs', ['--dry-run']);

    assert.strictEqual(result.status, 0, result.stderr);
    assert.match(result.stdout, /npm ci/);
    assert.doesNotMatch(result.stdout, /migrat/i);
    assert.doesNotMatch(result.stdout, /DATABASE_URL/);
  });

  it('check dry-run mirrors the required CI quality gates without deployment actions', () => {
    const result = runNodeScript('scripts/dev/check.mjs', ['--dry-run']);

    assert.strictEqual(result.status, 0, result.stderr);
    assert.match(result.stdout, /npm run lint/);
    assert.match(result.stdout, /npm run build/);
    assert.match(result.stdout, /git diff --check/);
    assert.match(result.stdout, /npm test/);
    assert.match(result.stdout, /node scripts\/test-identity-postgres\.mjs/);
    assert.doesNotMatch(result.stdout, /deploy/i);
    assert.doesNotMatch(result.stdout, /db:migrate/i);
  });

  it('Codespaces configuration bootstraps through npm run setup and forwards the app port', () => {
    const config = JSON.parse(readFileSync('.devcontainer/devcontainer.json', 'utf8'));

    assert.strictEqual(config.postCreateCommand, 'npm run setup');
    assert.ok(Array.isArray(config.forwardPorts));
    assert.ok(config.forwardPorts.includes(3000));
  });
});
