import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';

/**
 * The break-glass path for an owner locked out of the admin panel.
 *
 * It exists because password reset needs email, and email is not configured on
 * every deployment. It is gated by the operator's bootstrap secret, it only ever
 * touches an admin account, and it leaves two written records.
 */
const SECRET = 'test-bootstrap-secret';
const call = (ctx, body, headers = { 'x-bootstrap-secret': SECRET }) => ctx.request('/api/bootstrap/recover-admin', {
  method: 'POST', body, headers,
});

test('it sets a working password on an admin account and revokes every session', async () => {
  const ctx = await makeApp();
  const admin = await ctx.makeAdmin('recover-me@test.local');
  await ctx.register('recover-plain@test.local');

  // A live session for the account, to prove it is killed.
  const before = await ctx.request('/api/auth/me', { token: admin.token });
  assert.equal(before.status, 200);

  const res = await call(ctx, { email: 'recover-me@test.local', password: 'BrandNewPass123' });
  assert.equal(res.status, 200);
  assert.equal(res.body.recovered, true);
  assert.equal(res.body.sessionsRevoked, true);

  const oldSession = await ctx.request('/api/auth/me', { token: admin.token });
  assert.equal(oldSession.status, 401, 'the old session is dead');

  const oldPassword = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'recover-me@test.local', password: 'AdminPassword123' },
  });
  assert.equal(oldPassword.status, 401, 'the old password no longer works');

  const fresh = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'recover-me@test.local', password: 'BrandNewPass123' },
  });
  assert.equal(fresh.status, 200, 'the new password signs in');

  // Two written records: one in the admin audit log, one in the activity log.
  const audit = await ctx.db.get(
    "SELECT action, target_id FROM admin_audit_log WHERE action = 'admin.password_recovered' AND target_id = ?",
    [admin.user.id],
  );
  assert.ok(audit, 'the admin audit log has the recovery');
  const activity = await ctx.db.get(
    "SELECT severity FROM activity_log WHERE user_id = ? AND kind = 'admin_password_recovered'",
    [admin.user.id],
  );
  assert.ok(activity, 'the activity log has the recovery');
  assert.equal(activity.severity, 'high');

  // A normal user is untouched by all of this.
  const stillWorks = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'recover-plain@test.local', password: 'TestPassword123' },
  });
  assert.equal(stillWorks.status, 200);
});

test('a wrong secret is refused and the password does not change', async () => {
  const ctx = await makeApp();
  await ctx.makeAdmin('recover-wrong@test.local');
  const res = await call(ctx, { email: 'recover-wrong@test.local', password: 'BrandNewPass123' }, { 'x-bootstrap-secret': 'nope' });
  assert.equal(res.status, 403);
  const login = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'recover-wrong@test.local', password: 'AdminPassword123' },
  });
  assert.equal(login.status, 200, 'the old password still works');
});

test('a non-admin account is refused, and an unknown one gets the same answer', async () => {
  const ctx = await makeApp();
  await ctx.register('recover-user@test.local');
  const plain = await call(ctx, { email: 'recover-user@test.local', password: 'BrandNewPass123' });
  assert.equal(plain.status, 403);
  const unknown = await call(ctx, { email: 'nobody@test.local', password: 'BrandNewPass123' });
  assert.equal(unknown.status, 403);
  assert.equal(plain.body.error.message, unknown.body.error.message, 'the answers are indistinguishable');

  const login = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'recover-user@test.local', password: 'TestPassword123' },
  });
  assert.equal(login.status, 200, 'the user password was not touched');
});

test('a weak password is refused before anything is written', async () => {
  const ctx = await makeApp();
  await ctx.makeAdmin('recover-weak@test.local');
  const res = await call(ctx, { email: 'recover-weak@test.local', password: 'short' });
  assert.equal(res.status, 400);
  assert.ok(Array.isArray(res.body.error.details?.problems));
  const login = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'recover-weak@test.local', password: 'AdminPassword123' },
  });
  assert.equal(login.status, 200);
});

test('the route is completely off when no bootstrap secret is configured', async () => {
  const ctx = await makeApp({ BOOTSTRAP_SECRET: '' });
  await ctx.db.run(
    "INSERT INTO users (id, email, password_hash, display_name, role, status, referral_code, created_at, updated_at) VALUES ('usr_x','someone@test.local','pbkdf2$sha256$1000$aa$bb','Someone','admin','active','REFX','2026-01-01','2026-01-01')",
  );
  const res = await ctx.request('/api/bootstrap/recover-admin', {
    method: 'POST', body: { email: 'someone@test.local', password: 'BrandNewPass123' },
    headers: { 'x-bootstrap-secret': 'anything' },
  });
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, 'BOOTSTRAP_DISABLED');
});

test('an admin address can be changed, and only with the secret', async () => {
  const ctx = await makeApp();
  const admin = await ctx.makeAdmin('old-address@test.local');
  const live = await ctx.request('/api/auth/me', { token: admin.token });
  assert.equal(live.status, 200);

  const change = (body, secret = SECRET) => ctx.request('/api/bootstrap/change-admin-email', {
    method: 'POST', body, headers: { 'x-bootstrap-secret': secret },
  });

  const res = await change({ email: 'old-address@test.local', newEmail: 'New-Address@Test.local' });
  assert.equal(res.status, 200);
  assert.equal(res.body.to, 'new-address@test.local', 'the address is stored lowercased');

  // Same account: same id, same role, nothing else moved.
  const row = await ctx.db.get('SELECT id, email, role, admin_role, email_verified FROM users WHERE id = ?', [admin.user.id]);
  assert.equal(row.email, 'new-address@test.local');
  assert.equal(row.role, 'admin');
  assert.equal(Number(row.email_verified), 0, 'a new address starts unverified');

  // The old session is dead, the old address cannot sign in, the new one can.
  assert.equal((await ctx.request('/api/auth/me', { token: admin.token })).status, 401);
  const oldLogin = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'old-address@test.local', password: 'AdminPassword123' },
  });
  assert.equal(oldLogin.status, 401);
  const newLogin = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'new-address@test.local', password: 'AdminPassword123' },
  });
  assert.equal(newLogin.status, 200);

  const audit = await ctx.db.get(
    "SELECT details FROM admin_audit_log WHERE action = 'admin.email_changed' AND target_id = ?", [admin.user.id],
  );
  assert.ok(audit, 'the change is audited');
  assert.match(audit.details, /old-address@test\.local/);
});

test('the address change refuses a wrong secret, a taken address and a non-admin', async () => {
  const ctx = await makeApp();
  const admin = await ctx.makeAdmin('change-a@test.local');
  await ctx.register('taken@test.local');
  await ctx.register('plain-change@test.local');

  const call = (body, secret = SECRET) => ctx.request('/api/bootstrap/change-admin-email', {
    method: 'POST', body, headers: { 'x-bootstrap-secret': secret },
  });

  assert.equal((await call({ email: 'change-a@test.local', newEmail: 'taken@test.local' })).status, 409);
  assert.equal((await call({ email: 'plain-change@test.local', newEmail: 'other@test.local' })).status, 403);
  assert.equal((await call({ email: 'nobody@test.local', newEmail: 'other@test.local' })).status, 403);
  assert.equal((await call({ email: 'change-a@test.local', newEmail: 'not-an-email' })).status, 400);
  assert.equal((await call({ email: 'change-a@test.local', newEmail: 'fresh@test.local' }, 'wrong')).status, 403);

  // Nothing changed, and the account still signs in on its own address.
  const row = await ctx.db.get('SELECT email FROM users WHERE id = ?', [admin.user.id]);
  assert.equal(row.email, 'change-a@test.local');
  const login = await ctx.request('/api/auth/login', {
    method: 'POST', body: { email: 'change-a@test.local', password: 'AdminPassword123' },
  });
  assert.equal(login.status, 200);
});
