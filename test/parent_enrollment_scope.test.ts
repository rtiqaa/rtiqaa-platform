import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { generateToken } from '../server/platform/auth.ts';

test('parent enrollment directory returns only linked students in the memory adapter', async () => {
  process.env.NODE_ENV = 'test';
  db.resetData();
  const organization = db.getOrganizationBySlug('horizon')!;
  const parent = db.getUsersByOrg(organization.id, 'PARENT')[0];
  const links = db.getParentStudentLinks(organization.id, { parentId: parent.id });
  const linkedIds = new Set(links.map(link => link.studentId));
  const all = db.getStudentEnrollments(organization.id);
  assert.ok(linkedIds.size > 0);
  assert.ok(all.some(enrollment => !linkedIds.has(enrollment.studentId)), 'fixture includes an unrelated student');
  const membership = db.getMembership(parent.id, organization.id)!;
  const token = generateToken(parent, organization.id, 'PARENT', membership.id, 'ORGANIZATION');
  const app = await createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/academic/enrollments`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.data.map((row: { id: string }) => row.id).sort(),
      all.filter(row => linkedIds.has(row.studentId)).map(row => row.id).sort());
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
