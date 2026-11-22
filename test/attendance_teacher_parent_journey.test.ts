import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { attendanceFixtures } from './helpers/attendanceFixtures.ts';

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement(child)) return [];
    const element = child as React.ReactElement<{ children?: React.ReactNode }>;
    return [element, ...elements(element.props.children)];
  });
}

async function mountAttendance(actor: { id: string; role: string; organizationId: string }, initialStudentId?: string) {
  const slots: any[] = [];
  const cleanups = new Map<number, () => void>();
  let cursor = 0;
  let dirty = false;
  let effects: (() => void)[] = [];
  let disposed = false;
  const hooks = {
    useState(initial: any) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (next: any) => { if (disposed) return; slots[i] = typeof next === 'function' ? next(slots[i]) : next; dirty = true; }];
    },
    useRef(initial: any) { const i = cursor++; return slots[i] ||= { current: initial }; },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const i = cursor++;
      if (!slots[i] || deps.some((dep, n) => !Object.is(dep, slots[i][n]))) effects.push(() => {
        cleanups.get(i)?.(); cleanups.delete(i);
        const cleanup = effect(); if (cleanup) cleanups.set(i, cleanup);
      });
      slots[i] = deps;
    },
  };
  const auth = { user: actor, activeContext: { type: 'ORGANIZATION', organizationId: actor.organizationId, membershipId: 'member_' + actor.id, role: actor.role } };
  const result = await build({
    stdin: { contents: "export {AttendancePage} from './src/platform/pages/AttendancePage'; export {platformApi} from './src/platform/services/api';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'attendance-journey-ui', setup(builder) {
      builder.onResolve({ filter: /^attendance-ui-host$/ }, () => ({ path: 'attendance-ui-host', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('AttendancePage.tsx') ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
      builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
        ? "export const usePlatformAuth = () => require('attendance-ui-host').auth;"
        : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('attendance-ui-host').hooks;" }));
    } }],
  });
  const module = { exports: {} as { AttendancePage: (props: any) => React.ReactNode; platformApi: any } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'attendance-ui-host' ? { hooks, auth } : nativeRequire(name), module, module.exports,
  );
  module.exports.platformApi.setToken(actor.id);
  module.exports.platformApi.setTenantSlug(actor.organizationId);
  const render = () => {
    for (let n = 0; n < 12; n++) {
      cursor = 0; dirty = false; effects = [];
      const tree = module.exports.AttendancePage({ initialStudentId });
      effects.forEach(effect => effect());
      if (!dirty) return tree;
    }
    throw new Error('Attendance journey hooks did not settle');
  };
  // Every async UI handler returns its save promise; initial reads need a bounded
  // wait for actual loopback HTTP rather than a mocked already-resolved promise.
  const settle = async (ready: () => boolean) => {
    const deadline = Date.now() + 5000;
    while (!ready()) {
      assert.ok(Date.now() < deadline, 'attendance UI did not reach the expected state');
      await new Promise(resolve => setTimeout(resolve, 10));
      render();
    }
  };
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const button = (label: string, within: React.ReactNode = render()) => {
    const node = elements(within).find(element => element.type === 'button' && renderToStaticMarkup(element).includes(label));
    assert.ok(node, 'Missing attendance button: ' + label);
    return node;
  };
  render();
  return { html, render, button, settle, controls: () => elements(render()), dispose: () => { disposed = true; cleanups.forEach(cleanup => cleanup()); } };
}

it('persists teacher roll-call and shows only the selected linked child to the parent after a lost save response', async t => {
  // The embedded engine is created without a path or external connection URL.
  // No real pg client is allowed to reach a socket in this test.
  const database = new PGlite({ extensions: { vector, uuid_ossp } });
  const originalFetch = globalThis.fetch;
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const savedEnv = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL, PGMAX_POOL: process.env.PGMAX_POOL };
  let server: Server | undefined;
  let closePool: (() => Promise<void>) | undefined;
  const pages: Awaited<ReturnType<typeof mountAttendance>>[] = [];
  t.after(async () => {
    pages.forEach(page => page.dispose());
    globalThis.fetch = originalFetch;
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    server?.closeAllConnections();
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await closePool?.(); await database.close();
    for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://unused@127.0.0.1/rtiqa_identity_test_embedded_attendance';
  process.env.PGMAX_POOL = '1';
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) } });
  for (const path of ['schema', 'migrations/002_universal_identity_and_sis', 'migrations/003_durable_identity', 'migrations/004_attendance_session_notes', 'migrations/005_attendance_session_integrity']) {
    await database.exec(fs.readFileSync('src/db/' + path + '.sql', 'utf8').replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, ''));
  }
  for (const version of ['001_initial_schema', '002_universal_identity_and_sis', '003_durable_identity', '004_attendance_session_notes', '005_attendance_session_integrity']) await database.query('INSERT INTO _schema_migrations(version) VALUES($1)', [version]);
  const query = async (sql: string, params?: any[]) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql.trim())) { await database.exec(sql); return { rows: [], rowCount: 0 }; }
    const result = await database.query(sql, params);
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
  };
  await attendanceFixtures({ query } as any);
  await database.query("INSERT INTO parent_student_links(id,organization_id,parent_id,student_id) VALUES('second_link_a','a','parent_a','probation_a')");
  // Actual attendance routes + durable persistence + tenant transactions. Only
  // auth transport and unreachable development-memory dependencies are replaced.
  const result = await build({
    stdin: { contents: "export {attendanceRouter} from './server/platform/routes/attendanceRoutes'; export {closePostgresPool} from './src/db/postgres';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'embedded-attendance-boundaries', setup(builder) {
      builder.onResolve({ filter: /^attendance-sql-host$/ }, () => ({ path: 'attendance-sql-host', external: true }));
      builder.onResolve({ filter: /^pg$/ }, () => ({ path: 'pg', namespace: 'fixture' }));
      builder.onResolve({ filter: /\/(auth|db|academicPersistence|rbacPersistence)\.ts$/ }, args => ({ path: args.path.split('/').pop()!, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'pg'
        ? "const h = () => require('attendance-sql-host'); export default {Pool: class { on(){} query(...a){return h().query(...a)} async connect(){return {query:(...a)=>h().query(...a),release(){}}} async end(){} }};"
        : args.path === 'auth.ts'
        ? "export const requireAuth = require('attendance-sql-host').authenticate; export const requireRoles = roles => (req,res,next) => roles.includes(req.user.role) ? next() : res.status(403).json({success:false,error:'FORBIDDEN'});"
        : "const blocked = new Proxy({}, {get(){throw new Error('Unexpected non-durable attendance dependency')}}); export const db=blocked; export const academicPersistence=blocked; export const getTeacherCourseScope=()=>{throw new Error('Unexpected memory scope')};" }));
    } }],
  });
  const actors: Record<string, { id: string; role: string; organizationId: string; email: string }> = {};
  for (const org of ['a', 'b']) for (const [name, role] of [['teacher', 'TEACHER'], ['parent', 'PARENT']] as const) actors[name + '_' + org] = { id: name + '_' + org, role, organizationId: org, email: name + '_' + org + '@example.test' };
  const authenticate = (req: any, res: any, next: () => void) => {
    const actor = actors[String(req.headers.authorization || '').replace(/^Bearer /, '')];
    if (!actor) return res.status(401).json({ success: false });
    req.user = actor; req.organization = { id: actor.organizationId }; next();
  };
  const module = { exports: {} as { attendanceRouter: express.Router; closePostgresPool: () => Promise<void> } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'attendance-sql-host' ? { query, authenticate } : nativeRequire(name), module, module.exports,
  );
  closePool = module.exports.closePostgresPool;
  const app = express(); app.use(express.json());
  app.use('/api/v1/attendance', module.exports.attendanceRouter);
  // These two read-only companion routes are fixtures; attendance routes above
  // are the actual production router and execute its actual persistence SQL.
  app.get('/api/v1/academic/classrooms', authenticate, async (req: any, res) => res.json({ success: true, data: (await database.query('SELECT id,name FROM classrooms WHERE organization_id=$1 ORDER BY id', [req.organization.id])).rows }));
  app.get('/api/v1/academic/parent-links', authenticate, async (req: any, res) => res.json({ success: true, data: (await database.query('SELECT p.id,p.student_id AS "studentId",u.full_name AS "studentName" FROM parent_student_links p JOIN users u ON u.id=p.student_id WHERE p.organization_id=$1 AND p.parent_id=$2 ORDER BY p.id', [req.organization.id, req.user.id])).rows }));
  server = await new Promise<Server>(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  let loseSaveResponse = true;
  let saveRequests = 0;
  globalThis.fetch = async (input, options) => {
    const response = await originalFetch(new URL(String(input), base), options);
    if (String(input).endsWith('/roll-call') && options?.method === 'POST') {
      saveRequests++;
      if (loseSaveResponse && response.ok) { loseSaveResponse = false; await response.text(); throw new Error('Simulated lost response after commit'); }
    }
    return response;
  };
  const teacher = await mountAttendance(actors.teacher_a); pages.push(teacher);
  await teacher.settle(() => teacher.controls().some(node => node.type === 'select' && node.props.value === 'class_a'));
  await teacher.settle(() => teacher.html().includes('افتح جلسة لعرض كشف الحضور'));
  const dateInput = teacher.controls().find(node => node.type === 'input' && node.props.type === 'date'); assert.ok(dateInput);
  await dateInput.props.onChange({ target: { value: '2026-10-29' } });
  teacher.button('جلسة نداء / حصة').props.onClick();
  const form = teacher.controls().find(node => node.type === 'form'); assert.ok(form);
  await form.props.onSubmit({ preventDefault() {} });
  await teacher.settle(() => teacher.html().includes('student_a') && teacher.html().includes('probation_a'));
  const row = teacher.controls().find(node => node.type === 'tr' && renderToStaticMarkup(node).includes('student_a')); assert.ok(row);
  teacher.button('غائب', row).props.onClick();
  await teacher.button('حفظ واعتماد الكشف').props.onClick();
  assert.match(teacher.html(), /تعذر حفظ سجل الحضور/);
  assert.equal((await database.query('SELECT * FROM attendance_records')).rows.length, 2, 'first request committed despite lost response');
  await teacher.button('حفظ واعتماد الكشف').props.onClick();
  assert.equal(saveRequests, 2);
  assert.match(teacher.html(), /تم الحفظ بنجاح/);
  assert.equal(teacher.button('تم الحفظ بنجاح').props.disabled, true, 'completed roll-call must be read-only');
  const records = (await database.query<any>('SELECT student_id,status,session_id FROM attendance_records ORDER BY student_id')).rows;
  assert.deepEqual(records.map(record => [record.student_id, record.status]), [['probation_a', 'PRESENT'], ['student_a', 'ABSENT']]);
  assert.equal((await database.query("SELECT * FROM audit_logs WHERE action='RECORD_SESSION_ROLL_CALL'")).rows.length, 1, 'retry must not duplicate the committed write or audit');
  teacher.dispose();
  const parent = await mountAttendance(actors.parent_a, 'student_a'); pages.push(parent);
  await parent.settle(() => parent.html().includes('student_a') && parent.html().includes('غائب'));
  assert.match(parent.html(), />0%<\/span>/);
  const change = parent.controls().find(node => node.type === 'select' && node.props['aria-label'] === 'اختر الطالب'); assert.ok(change);
  change.props.onChange({ target: { value: 'probation_a' } });
  await parent.settle(() => parent.html().includes('100%'));
  assert.match(parent.html(), /100%/);
  assert.equal((parent.html().match(/>حاضر<\/span>/g) || []).length, 1, 'selected second child must have exactly its persisted present record');
  const secondSummary = await originalFetch(base + '/api/v1/attendance/summary?studentId=probation_a', { headers: { Authorization: 'Bearer parent_a' } });
  const secondData = (await secondSummary.json()).data;
  assert.equal(secondData.totalDays, 1);
  assert.deepEqual(secondData.records.map((record: any) => [record.studentId, record.status]), [['probation_a', 'PRESENT']]);
  parent.dispose();
  const reopened = await mountAttendance(actors.parent_a, 'student_a'); pages.push(reopened);
  await reopened.settle(() => reopened.html().includes('student_a') && reopened.html().includes('غائب'));
  assert.doesNotMatch(reopened.html(), /100%/);
  for (const [actor, student] of [['parent_a', 'student_b'], ['parent_b', 'student_a']]) {
    const response = await originalFetch(base + '/api/v1/attendance/summary?studentId=' + student, { headers: { Authorization: 'Bearer ' + actor } });
    assert.ok([403, 404].includes(response.status), 'cross-school child must be denied');
  }
  await database.query("DELETE FROM parent_student_links WHERE organization_id='a' AND parent_id='parent_a' AND student_id='student_a'");
  const denied = await originalFetch(base + '/api/v1/attendance/summary?studentId=student_a', { headers: { Authorization: 'Bearer parent_a' } });
  assert.equal(denied.status, 403, 'revoked child link must prevent reading saved attendance');
});
