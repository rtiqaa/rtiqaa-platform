import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync('server/platform/index.ts', 'utf8');
const route = fs.readFileSync('server/platform/routes/durableAuditRoutes.ts', 'utf8');
const dashboardRoute = fs.readFileSync('server/platform/routes/dashboardRoutes.ts', 'utf8');
const persistence = fs.readFileSync('server/platform/auditLogPersistence.ts', 'utf8');

test('durable audit router is mounted before the legacy dashboard router', () => {
  const durable = index.indexOf("platformApiRouter.use('/dashboard', requireOrg, durableAuditRouter)");
  const legacy = index.indexOf("platformApiRouter.use('/dashboard', requireOrg, dashboardRouter)");
  assert.ok(durable >= 0);
  assert.ok(legacy > durable);
  assert.match(route, /listAuditLogs\(/);
});

test('organization update awaits durable audit persistence before sending success', () => {
  assert.doesNotMatch(route, /res\.on\(['"]finish['"]/);
  assert.match(dashboardRoute, /await\s+recordAuditLog\(/);
  const auditWrite = dashboardRoute.indexOf('await recordAuditLog(');
  const successResponse = dashboardRoute.indexOf('res.json({ success: true, data: updated || org })');
  assert.ok(auditWrite >= 0);
  assert.ok(successResponse > auditWrite);
});

test('audit persistence uses existing audit_logs table with tenant-scoped SQL', () => {
  assert.match(persistence, /INSERT INTO audit_logs/);
  assert.match(persistence, /FROM audit_logs/);
  assert.match(persistence, /organization_id\s*=\s*\$1/);
  assert.match(persistence, /identity\.transaction/);
});
