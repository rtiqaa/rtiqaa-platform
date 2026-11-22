import assert from 'node:assert/strict';

/** Integration fixture: create a global account through the public API, then
 * create its optional organization through the authenticated public API. */
export async function registerSchoolFixture(url: string, options: RequestInit) {
  const data = JSON.parse(String(options.body));
  const account = await fetch(url.replace(/\/register-school$/, '/register'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: data.adminName, email: data.adminEmail, password: data.password }),
  });
  assert.equal(account.status, 201, 'Fixture must create a real global account first');
  const session = await account.json();
  assert.equal(session.user.memberships.length, 0);
  assert.equal(session.activeContext.type, 'PERSONAL');
  return fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${session.token}` } });
}
