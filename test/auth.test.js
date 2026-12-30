import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, ip } from './helpers.js';

describe('registration and login', () => {
  let ctx;
  before(async () => { ctx = await makeApp(); });

  it('registers a new account and returns a session token', async () => {
    const res = await ctx.register('alice@test.local', { displayName: 'Alice' });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.email, 'alice@test.local');
    assert.equal(res.body.user.role, 'user');
    assert.ok(res.body.token.length > 20);
    assert.equal(res.body.user.password, undefined);
    assert.equal(res.body.user.passwordHash, undefined);
  });

  it('never returns the password hash', async () => {
    const row = await ctx.db.get('SELECT password_hash FROM users WHERE email = ?', ['alice@test.local']);
    assert.ok(row.password_hash.startsWith('pbkdf2$sha256$'));
    assert.ok(!row.password_hash.includes('TestPassword123'));
  });

  it('rejects an invalid email address', async () => {
    const res = await ctx.register('not-an-email');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'BAD_REQUEST');
  });

  it('rejects a weak password and lists the problems', async () => {
    const res = await ctx.request('/api/auth/register', {
      method: 'POST', body: { email: 'weak@test.local', password: 'short', displayName: 'Weak' },
    });
    assert.equal(res.status, 400);
    assert.ok(res.body.error.details.problems.length >= 2);
  });

  it('rejects a duplicate email with 409', async () => {
    const res = await ctx.register('alice@test.local');
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'EMAIL_TAKEN');
  });

  it('rejects an unknown referral code', async () => {
    const res = await ctx.register('bob@test.local', { referralCode: 'NOPE00' });
    assert.equal(res.status, 400);
  });

  it('links a valid referral code to the referrer', async () => {
    const referrer = await ctx.register('carol@test.local');
    const invited = await ctx.register('dave@test.local', { referralCode: referrer.body.user.referralCode });
    assert.equal(invited.status, 201);
    assert.equal(invited.body.user.referredBy, referrer.body.user.id);
  });

  it('signs in with the right password', async () => {
    const res = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'alice@test.local', password: 'TestPassword123' },
    });
    assert.equal(res.status, 200);
    assert.ok(res.body.token);
  });

  it('rejects a wrong password with 401', async () => {
    const res = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'alice@test.local', password: 'WrongPassword123' },
    });
    assert.equal(res.status, 401);
  });

  it('rejects /api/auth/me without a token', async () => {
    const res = await ctx.request('/api/auth/me');
    assert.equal(res.status, 401);
  });

  it('returns the current user for a valid token', async () => {
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'alice@test.local', password: 'TestPassword123' },
    });
    const me = await ctx.request('/api/auth/me', { token: login.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'alice@test.local');
  });

  it('revokes the session on logout', async () => {
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'alice@test.local', password: 'TestPassword123' },
    });
    const out = await ctx.request('/api/auth/logout', { method: 'POST', token: login.body.token });
    assert.equal(out.status, 200);
    const me = await ctx.request('/api/auth/me', { token: login.body.token });
    assert.equal(me.status, 401);
  });

  it('rejects an expired session', async () => {
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'alice@test.local', password: 'TestPassword123' },
    });
    await ctx.db.run('UPDATE sessions SET expires_at = ? WHERE user_id = ?', [
      new Date(Date.now() - 1000).toISOString(), login.body.user.id,
    ]);
    const me = await ctx.request('/api/auth/me', { token: login.body.token });
    assert.equal(me.status, 401);
  });

  it('blocks a suspended account from signing in', async () => {
    const user = await ctx.register('eve@test.local');
    await ctx.db.run("UPDATE users SET status = 'suspended' WHERE id = ?", [user.body.user.id]);
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'eve@test.local', password: 'TestPassword123' },
    });
    assert.equal(login.status, 403);
  });

  it('ignores a suspended account token that was issued earlier', async () => {
    const user = await ctx.register('frank@test.local');
    await ctx.db.run("UPDATE users SET status = 'suspended' WHERE id = ?", [user.body.user.id]);
    const me = await ctx.request('/api/auth/me', { token: user.body.token });
    assert.equal(me.status, 401);
  });

  it('refuses a second bootstrap once an admin exists', async () => {
    await ctx.makeAdmin();
    const again = await ctx.request('/api/bootstrap', {
      method: 'POST',
      body: { email: 'second@test.local', password: 'AdminPassword123' },
      headers: { 'x-bootstrap-secret': 'test-bootstrap-secret' },
    });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'ALREADY_BOOTSTRAPPED');
  });

  it('refuses bootstrap with the wrong secret', async () => {
    const fresh = await makeApp();
    const res = await fresh.request('/api/bootstrap', {
      method: 'POST',
      body: { email: 'x@test.local', password: 'AdminPassword123' },
      headers: { 'x-bootstrap-secret': 'wrong' },
    });
    assert.equal(res.status, 403);
  });
});

describe('session rotation and revocation', () => {
  it('a password change kills every other session, and the new one still works', async () => {
    const ctx = await makeApp({});
    const user = await ctx.register('rotate@test.local');
    const first = user.body.token;
    const second = (await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'rotate@test.local', password: 'TestPassword123' },
    })).body.token;

    const changed = await ctx.request('/api/me/password', {
      method: 'POST', token: second,
      body: { currentPassword: 'TestPassword123', newPassword: 'An0ther!Passw0rd' },
    });
    assert.equal(changed.status, 200);

    const oldSession = await ctx.request('/api/auth/me', { token: first });
    assert.equal(oldSession.status, 401, 'the older session is revoked');
    const newLogin = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'rotate@test.local', password: 'An0ther!Passw0rd' },
    });
    assert.equal(newLogin.status, 200);
    const fresh = await ctx.request('/api/auth/me', { token: newLogin.body.token });
    assert.equal(fresh.status, 200);
  });

  it('a token cannot be replayed after logout', async () => {
    const ctx = await makeApp({});
    const user = await ctx.register('replay@test.local');
    await ctx.request('/api/auth/logout', { method: 'POST', token: user.body.token });
    const after = await ctx.request('/api/auth/me', { token: user.body.token });
    assert.equal(after.status, 401);
  });
});
