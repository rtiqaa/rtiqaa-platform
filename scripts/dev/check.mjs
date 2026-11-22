import { spawnSync } from 'node:child_process';

const isDryRun = process.argv.includes('--dry-run');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const steps = [
  { command: npmCommand, args: ['run', 'lint'] },
  {
    command: npmCommand,
    args: ['run', 'build'],
    env: (() => {
      const env = { ...process.env, RUN_MIGRATIONS: 'false' };
      delete env.DATABASE_URL;
      delete env.DIRECT_DATABASE_URL;
      return env;
    })(),
  },
  { command: 'git', args: ['diff', '--check'] },
  { command: 'git', args: ['diff', '--exit-code', '--', 'api/index.js'] },
  { command: npmCommand, args: ['test'] },
  { command: process.execPath, args: ['scripts/test-identity-postgres.mjs'] },
];

function displayStep(step) {
  if (step.command === process.execPath && step.args[0] === 'scripts/test-identity-postgres.mjs') {
    return 'node scripts/test-identity-postgres.mjs';
  }
  const command = step.command === npmCommand ? 'npm' : step.command;
  return [command, ...step.args].join(' ');
}

if (isDryRun) {
  for (const step of steps) console.log(displayStep(step));
  process.exit(0);
}

for (const step of steps) {
  const label = displayStep(step);
  console.log(`\n==> ${label}`);
  const result = spawnSync(step.command, step.args, {
    stdio: 'inherit',
    env: step.env ?? process.env,
    shell: process.platform === 'win32' && step.command.endsWith('.cmd'),
  });
  if (result.status !== 0) {
    console.error(`\nCheck failed: ${label}`);
    process.exit(result.status ?? 1);
  }
}

console.log('\nAll Rtiqa development checks passed.');
