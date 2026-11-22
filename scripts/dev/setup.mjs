import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const isDryRun = process.argv.includes('--dry-run');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const requiredNode = pkg.engines?.node;
const requiredNpm = typeof pkg.packageManager === 'string'
  ? pkg.packageManager.replace(/^npm@/, '')
  : undefined;

function run(command, args, options = {}) {
  const display = [command, ...args].join(' ');
  if (isDryRun) {
    console.log(display);
    return;
  }

  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: process.env,
    ...options,
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (isDryRun) {
  console.log(`require Node ${requiredNode}`);
  console.log(`ensure npm ${requiredNpm}`);
  console.log('npm ci');
  process.exit(0);
}

const actualNode = process.version.replace(/^v/, '');
if (requiredNode && actualNode !== requiredNode) {
  console.error(`Node ${requiredNode} is required; current runtime is ${actualNode}.`);
  process.exit(1);
}

const npmVersionResult = spawnSync(npmCommand, ['--version'], { encoding: 'utf8' });
const actualNpm = npmVersionResult.status === 0 ? npmVersionResult.stdout.trim() : null;
if (requiredNpm && actualNpm !== requiredNpm) {
  console.log(`Installing required npm ${requiredNpm} (current: ${actualNpm ?? 'unavailable'})...`);
  run(npmCommand, ['install', '--global', `npm@${requiredNpm}`]);
}

run(npmCommand, ['ci']);
console.log('Rtiqa development setup complete.');
