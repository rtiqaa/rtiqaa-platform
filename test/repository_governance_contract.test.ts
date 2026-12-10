import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
  scripts?: Record<string, string>;
};
const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
const codeql = readFileSync('.github/workflows/codeql.yml', 'utf8');
const dependabot = readFileSync('.github/dependabot.yml', 'utf8');
const codeowners = readFileSync('.github/CODEOWNERS', 'utf8');
const prTemplate = readFileSync('.github/pull_request_template.md', 'utf8');

test('the canonical npm test command discovers every root-level test file', () => {
  assert.match(packageJson.scripts?.test ?? '', /test\/\*\.test\.ts/);
});

test('every isolated PostgreSQL test file is explicitly executed by CI', () => {
  const isolatedFiles = readdirSync('test/isolated')
    .filter((name) => name.endsWith('.test.ts'))
    .map((name) => join('test/isolated', name));

  assert.ok(isolatedFiles.length > 0, 'expected isolated PostgreSQL regression suites');
  for (const file of isolatedFiles) {
    assert.ok(
      ci.includes(`node scripts/test-identity-postgres.mjs ${file}`),
      `CI must explicitly execute ${file}`,
    );
  }
});

test('all third-party GitHub Actions are pinned to immutable commit SHAs', () => {
  const workflowFiles = readdirSync('.github/workflows').filter((name) => name.endsWith('.yml'));
  const unpinned: string[] = [];

  for (const name of workflowFiles) {
    const source = readFileSync(join('.github/workflows', name), 'utf8');
    for (const line of source.split(/\r?\n/)) {
      if (/^\s*uses:\s*/.test(line) && !/@[a-f0-9]{40}(?:\s+#|\s*$)/.test(line)) {
        unpinned.push(`${name}: ${line.trim()}`);
      }
    }
  }

  assert.deepEqual(unpinned, [], `Unpinned GitHub Actions: ${unpinned.join('; ')}`);
});

test('CodeQL runs security-extended analysis on pull requests and scheduled scans', () => {
  assert.match(codeql, /pull_request:\s*\n\s*branches:\s*\[\s*"\*\*"\s*\]/);
  assert.match(codeql, /queries:\s*security-extended/);
  assert.match(codeql, /github\/codeql-action\/(?:init|analyze)@[a-f0-9]{40}/);
});

test('Dependabot covers application, workflow, and container dependencies', () => {
  for (const ecosystem of ['npm', 'github-actions', 'docker']) {
    assert.match(dependabot, new RegExp(`package-ecosystem: ${ecosystem}`));
  }
});

test('repository-wide owner review and evidence requirements are present', () => {
  assert.match(codeowners, /^\* @rtiqa$/m);
  assert.match(prTemplate, /Full required CI run passed on this exact head SHA/);
  assert.match(prTemplate, /Intellectual property and third-party material/);
});

test('public source availability does not silently grant an outbound license', () => {
  assert.equal(existsSync('COPYRIGHT.md'), true);
  assert.equal(existsSync('LICENSE'), false);
  const rights = readFileSync('COPYRIGHT.md', 'utf8');
  assert.match(rights, /No open-source or other outbound license is granted/);
});


test('unpublished package metadata preserves the reserved-rights distribution boundary', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  assert.equal(manifest.private, true);
  // Preserve the reviewed package metadata: the package files are pinned by the
  // production attendance workflows. An outbound license requires a separate review.
  assert.equal(manifest.license, undefined);
  assert.equal(lock.packages[''].license, undefined);
});

test('dependency license metadata is available for review', () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  assert.equal(lock.lockfileVersion, 3);
  const packages = Object.entries(lock.packages) as [string, { license?: unknown }][];
  const dependencies = packages.filter(([name]) => name !== '');
  assert.ok(dependencies.length > 0, 'Expected dependency inventory');
  const missing = dependencies
    .filter(([, pkg]) => typeof pkg.license !== 'string' || !pkg.license.trim())
    .map(([name]) => name);
  assert.deepEqual(missing, [], 'Review missing dependency license declarations');
});

test('dependency review enforces vulnerability and license checks', () => {
  assert.match(ci, /actions\/dependency-review-action@[a-f0-9]{40}/);
  assert.match(ci, /fail-on-severity: moderate/);
  assert.match(ci, /vulnerability-check: true/);
  assert.match(ci, /license-check: true/);
  assert.match(ci, /deny-licenses:.*AGPL-3\.0-only/);
  assert.doesNotMatch(ci, /warn-only: true/);
});
