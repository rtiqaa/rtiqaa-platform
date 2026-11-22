import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import { attendanceFixtures } from './attendanceFixtures.ts';
import type { mountJourneyPage } from './pageJourneyHost.ts';
import type { identity } from '../../server/platform/identity/index.ts';
import type { academicPersistence } from '../../server/platform/academicPersistence.ts';
import type { createAuthorizedAssignment, getTeacherCourseScope } from '../../server/platform/rbacPersistence.ts';

type JourneyActor = { id: string; role: string; organizationId: string; email: string };
type JourneyRequest = express.Request & {
  user?: JourneyActor;
  organization?: { id: string; slug: string; name: string };
};

const journeyActors = (): Record<string, JourneyActor> => {
  const actors: Record<string, JourneyActor> = {};
  for (const org of ['a', 'b']) for (const [name, role] of [['admin', 'ORG_ADMIN'], ['parent', 'PARENT'], ['teacher', 'TEACHER'], ['peer', 'TEACHER']] as const) actors[`${name}_${org}`] = { id: `${name}_${org}`, role, organizationId: org, email: `${name}_${org}@example.test` };
  actors.other_parent_a = { id: 'other_parent_a', role: 'PARENT', organizationId: 'a', email: 'other@example.test' };
  return actors;
};

export const createStudentJourneyEnvironment = async (t: TestContext) => {
  const database = new PGlite({ extensions: { vector, uuid_ossp } });
  const originalFetch = globalThis.fetch;
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const savedEnv = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL, PGMAX_POOL: process.env.PGMAX_POOL };
  let server: Server | undefined;
  let closePool: (() => Promise<void>) | undefined;
  const pages: Awaited<ReturnType<typeof mountJourneyPage>>[] = [];
  t.after(async () => {
    pages.forEach(page => page.dispose());
    globalThis.fetch = originalFetch;
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    server?.closeAllConnections();
    const activeServer = server;
    if (activeServer) await new Promise<void>(resolve => activeServer.close(() => resolve()));
    await closePool?.(); await database.close();
    for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://unused@127.0.0.1/rtiqa_identity_test_embedded_admission';
  process.env.PGMAX_POOL = '1';
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) } });
  for (const path of ['schema', 'migrations/002_universal_identity_and_sis', 'migrations/003_durable_identity', 'migrations/004_attendance_session_notes', 'migrations/005_attendance_session_integrity']) {
    await database.exec(fs.readFileSync(`src/db/${path}.sql`, 'utf8').replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, ''));
  }
  for (const version of ['001_initial_schema', '002_universal_identity_and_sis', '003_durable_identity', '004_attendance_session_notes', '005_attendance_session_integrity']) await database.query('INSERT INTO _schema_migrations(version) VALUES($1)', [version]);
  const query = async (sql: string, params?: unknown[]) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql.trim())) { await database.exec(sql); return { rows: [], rowCount: 0 }; }
    const result = await database.query(sql, params);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  await attendanceFixtures({ query });
  await database.query("INSERT INTO users(id,email,full_name,role) VALUES('other_parent_a','other@example.test','Unrelated Parent','PARENT')");
  await database.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES('other_parent_member','other_parent_a','a','PARENT','ACTIVE')");
  let connectionQueue = Promise.resolve();
  const connect = async () => {
    const previous = connectionQueue;
    let release!: () => void;
    connectionQueue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    return { query, release };
  };
  const actors = journeyActors();
  const authenticate = (req: JourneyRequest, res: express.Response, next: express.NextFunction) => {
    const actor = actors[String(req.headers.authorization || '').replace(/^Bearer /, '')];
    if (!actor) { res.status(401).json({ success: false }); return; }
    req.user = actor; req.organization = { id: actor.organizationId, slug: actor.organizationId, name: 'Fixture School' }; next();
  };
  const result = await build({
    stdin: { contents: "export {studentBehaviorUpdateRouter} from './server/platform/routes/studentBehaviorUpdateRoutes'; export {studentRouter} from './server/platform/routes/studentRoutes'; export {academicRouter} from './server/platform/routes/academicRoutes'; export {identity} from './server/platform/identity/index'; export {attendanceRouter} from './server/platform/routes/attendanceRoutes'; export {academicPersistence} from './server/platform/academicPersistence'; export {getTeacherCourseScope, createAuthorizedAssignment} from './server/platform/rbacPersistence'; export {closePostgresPool} from './src/db/postgres';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'embedded-admission-boundaries', setup(builder) {
      builder.onResolve({ filter: /^admission-sql-host$/ }, () => ({ path: 'admission-sql-host', external: true }));
      builder.onResolve({ filter: /^pg$/ }, () => ({ path: 'pg', namespace: 'fixture' }));
      builder.onResolve({ filter: /\/(auth|db|emailService|libraryResourceSecurity)\.ts$/ }, args => ({ path: args.path.split('/').pop()!, namespace: 'fixture' }));
      builder.onResolve({ filter: /storage\/persistence\.ts$/ }, () => ({ path: 'unused-storage', namespace: 'fixture' }));
      builder.onResolve({ filter: /quiz\/integrity\.ts$/ }, () => ({ path: 'unused', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'pg'
        ? "const h = () => require('admission-sql-host'); export default {Pool: class { on(){} query(...a){return h().query(...a)} connect(){return h().connect()} async end(){} }};"
        : args.path === 'auth.ts'
        ? "export const requireAuth = require('admission-sql-host').authenticate; export const organizationRoleOf = req => req.user.role; export const requireRoles = roles => (req,res,next) => roles.includes(req.user.role) ? next() : res.status(403).json({success:false,error:'FORBIDDEN'});"
        : args.path === 'emailService.ts'
        ? "export const emailService = {sendAccountSetupEmail: async () => ({success:true})};"
        : "const blocked = () => {throw new Error('Unexpected out-of-scope admission dependency')}; export const db=new Proxy({logAction: () => {}}, {get:(target,key) => key === 'logAction' ? target.logAction : blocked()}); export const assertQuizCourseDelete=blocked; export const getLibraryViewerCourseIds=blocked; export const getStudentCourseIds=blocked; export const storagePersistence=new Proxy({}, {get:blocked});" }));
    } }],
  });
  const module = { exports: {} as { studentBehaviorUpdateRouter: express.Router; studentRouter: express.Router; academicRouter: express.Router; attendanceRouter: express.Router; identity: typeof identity; academicPersistence: typeof academicPersistence; createAuthorizedAssignment: typeof createAuthorizedAssignment; getTeacherCourseScope: typeof getTeacherCourseScope; closePostgresPool: () => Promise<void> } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'admission-sql-host' ? { query, connect, authenticate } : nativeRequire(name), module, module.exports,
  );
  closePool = module.exports.closePostgresPool;
  const app = express(); app.use(express.json());
  app.use('/api/v1/students', module.exports.studentBehaviorUpdateRouter);
  app.use('/api/v1/students', module.exports.studentRouter);
  app.use('/api/v1/academic', module.exports.academicRouter);
  app.use('/api/v1/attendance', module.exports.attendanceRouter);
  app.get('/api/v1/users', authenticate, async (req: JourneyRequest, res) => { assert.ok(req.organization); res.json({ success: true, data: await module.exports.identity.getUsersByOrg(req.organization.id, 'PARENT') }); });
  app.get('/api/v1/gradebook/student/:id/performance', authenticate, (_req, res) => res.json({ success: true, data: { overallGpaPercent: 0, courses: [] } }));
  server = await new Promise<Server>(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  globalThis.fetch = (input, options) => originalFetch(new URL(String(input), base), options);
  return { database, base, originalFetch, actors, pages, academic: module.exports.academicPersistence, teacherScope: module.exports.getTeacherCourseScope, createAssignment: module.exports.createAuthorizedAssignment };
};
