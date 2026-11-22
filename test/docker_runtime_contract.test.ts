import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

it('Docker runtime matches the project Node major version', () => {
  const major = pkg.engines.node.split('.')[0];
  assert.match(dockerfile, new RegExp(`FROM node:${major}-alpine AS builder`));
  assert.match(dockerfile, new RegExp(`FROM node:${major}-alpine AS runner`));
});

it('Docker launches the actual server build output', () => {
  const output = pkg.scripts.build.split('--outfile=').find((part: string) => part.startsWith('dist/server.'))?.split(' ')[0];
  assert.ok(output, 'Cannot determine the bundled server output');
  assert.ok(dockerfile.includes(`CMD ["node", "${output}"]`));
});

it('Docker includes Vercel handler inputs and static assets in the builder', () => {
  assert.match(dockerfile, /^COPY api \.\/api$/m);
  assert.match(dockerfile, /^COPY public \.\/public$/m);
});

it('Docker retains the database migration files and does not auto-run migrations', () => {
  assert.match(dockerfile, /^COPY --from=builder \/app\/src\/db\/migrations \.\/src\/db\/migrations$/m);
  assert.equal(dockerfile.includes('RUN npm run db:migrate'), false);
  assert.equal(dockerfile.includes('RUN npx tsx src/db/migrate.ts'), false);
  assert.match(dockerfile, /^USER node$/m);
});
