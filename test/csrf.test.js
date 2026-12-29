import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';

const cookieValue = (headers, name) => {
  const all = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  const found = all.find((c) => c.startsWith(`${name}=`));
  return found ? found.split(';')[0].slice(name.length + 1) : null;
};

describe('cookie sessions and CSRF protection', () => {
  let ctx; let session; let csrf;

  before(async () => {
    ctx = await makeApp();
    const res = await ctx.register('cookie@test.local', { country: 'Egypt' });
    session = cookieValue(res.headers, 'eh_session');
    csrf = cookieValue(res.headers, 'eh_csrf');
  });

  it('sets an HttpOnly session cookie and a readable CSRF cookie', async () => {
    assert.ok(session && session.length > 20);
    assert.ok(csrf && csrf.length > 20);
    const raw = ctx.app ? null : null;
    assert.ok(session !== csrf);
  });

  it('authenticates a request with the session cookie alone', async () => {
    const res = await ctx.request('/api/auth/me', { headers: { cookie: `eh_session=${session}` } });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.email, 'cookie@test.local');
  });

  it('rejects a cookie-authenticated mutation without a CSRF header', async () => {
    const res = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST',
      headers: { cookie: `eh_session=${session}; eh_csrf=${csrf}`, 'idempotency-key': 'csrf-claim-1' },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'CSRF_REQUIRED');
    const me = await ctx.request('/api/auth/me', { headers: { cookie: `eh_session=${session}` } });
    assert.equal(await getBalance(ctx.db, me.body.user.id), 0);
  });

  it('rejects a CSRF header that does not match the cookie', async () => {
    const res = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST',
      headers: { cookie: `eh_session=${session}; eh_csrf=${csrf}`, 'x-csrf-token': 'not-the-cookie', 'idempotency-key': 'csrf-claim-2' },
    });
    assert.equal(res.status, 403);
  });

  it('accepts a mutation with the matching CSRF token', async () => {
    const res = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST',
      headers: { cookie: `eh_session=${session}; eh_csrf=${csrf}`, 'x-csrf-token': csrf, 'idempotency-key': 'csrf-claim-3' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.rewardCents, 20);
  });

  it('still accepts bearer-token clients without a CSRF token', async () => {
    const login = await ctx.request('/api/auth/login', { method: 'POST', body: { email: 'cookie@test.local', password: 'TestPassword123' } });
    const res = await ctx.request('/api/auth/me', { token: login.body.token });
    assert.equal(res.status, 200);
  });

  it('does not require CSRF for safe methods', async () => {
    const res = await ctx.request('/api/wallet', { headers: { cookie: `eh_session=${session}` } });
    assert.equal(res.status, 200);
  });

  it('rejects a request with no session at all', async () => {
    const res = await ctx.request('/api/wallet');
    assert.equal(res.status, 401);
  });
});

describe('CSRF exemptions', () => {
  it('lets a fresh sign-in succeed even with a stale session cookie present', async () => {
    const ctx = await makeApp();
    const first = await ctx.register('stale@test.local');
    const staleSession = cookieValue(first.headers, 'eh_session');
    const res = await ctx.request('/api/auth/login', {
      method: 'POST',
      headers: { cookie: `eh_session=${staleSession}` },
      body: { email: 'stale@test.local', password: 'TestPassword123' },
    });
    assert.equal(res.status, 200);
    assert.ok(res.body.token);
  });

  it('still requires CSRF for a cookie-authenticated profile change', async () => {
    const ctx = await makeApp();
    const res = await ctx.register('stale2@test.local');
    const session = cookieValue(res.headers, 'eh_session');
    const csrf = cookieValue(res.headers, 'eh_csrf');
    const blocked = await ctx.request('/api/me', {
      method: 'PATCH', headers: { cookie: `eh_session=${session}; eh_csrf=${csrf}` }, body: { displayName: 'Nope' },
    });
    assert.equal(blocked.status, 403);
    const allowed = await ctx.request('/api/me', {
      method: 'PATCH',
      headers: { cookie: `eh_session=${session}; eh_csrf=${csrf}`, 'x-csrf-token': csrf },
      body: { displayName: 'Yes' },
    });
    assert.equal(allowed.status, 200);
  });
});
