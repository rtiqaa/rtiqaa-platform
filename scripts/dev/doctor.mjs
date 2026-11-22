import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function commandVersion(command, args) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    shell: process.platform === 'win32' && command.endsWith('.cmd'),
  });
  if (result.status !== 0) return null;
  return result.stdout.trim();
}

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const requiredNode = pkg.engines?.node ?? null;
const requiredNpm = typeof pkg.packageManager === 'string'
  ? pkg.packageManager.replace(/^npm@/, '')
  : null;
const actualNode = process.version.replace(/^v/, '');
const actualNpm = commandVersion(npmCommand, ['--version']);
const dockerVersion = commandVersion('docker', ['--version']);

const report = {
  requiredNode,
  requiredNpm,
  actualNode,
  actualNpm,
  nodeMatches: requiredNode === actualNode,
  npmMatches: requiredNpm === actualNpm,
  packageLockPresent: existsSync(new URL('../../package-lock.json', import.meta.url)),
  dockerAvailable: Boolean(dockerVersion),
  dockerVersion,
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('Rtiqa development environment');
  console.log(`Node: ${actualNode} (required ${requiredNode}) ${report.nodeMatches ? 'OK' : 'MISMATCH'}`);
  console.log(`npm: ${actualNpm ?? 'unavailable'} (required ${requiredNpm}) ${report.npmMatches ? 'OK' : 'MISMATCH'}`);
  console.log(`package-lock.json: ${report.packageLockPresent ? 'OK' : 'MISSING'}`);
  console.log(`Docker: ${dockerVersion ?? 'not available (optional until local services are needed)'}`);
}

if (!report.nodeMatches || !report.npmMatches || !report.packageLockPresent) {
  process.exitCode = 1;
}
