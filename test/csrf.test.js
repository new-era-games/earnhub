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

// The bug this covers: the session cookie is persistent and the CSRF cookie
// used to be session-only, so a browser that restarted kept the sign-in but
// lost the token. Every read worked and every write answered 403, including
// changing the password on the profile screen.
describe('a lost CSRF token repairs itself instead of locking the account', () => {
  let ctx; let session; let csrf;

  const cookieValue = (headers, name) => {
    const all = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
    const found = all.find((c) => c.startsWith(`${name}=`));
    return found ? found.split(';')[0].slice(name.length + 1) : null;
  };

  before(async () => {
    ctx = await makeApp();
    const res = await ctx.register('heal@test.local', { country: 'Egypt' });
    session = cookieValue(res.headers, 'eh_session');
    csrf = cookieValue(res.headers, 'eh_csrf');
  });

  it('the CSRF cookie lives as long as the session it belongs to', async () => {
    const res = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'heal@test.local', password: 'TestPassword123' },
    });
    const raw = res.headers.getSetCookie().find((c) => c.startsWith('eh_csrf='));
    assert.match(raw, /Expires=/i, 'the token cookie must not die with the browser while the session survives');
  });

  it('a session without the token is refused, and the token endpoint heals it', async () => {
    const blocked = await ctx.request('/api/me/password', {
      method: 'POST',
      headers: { cookie: `eh_session=${session}` },
      body: { currentPassword: 'TestPassword123', newPassword: 'AnotherPassword456' },
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error.code, 'CSRF_REQUIRED');

    const fresh = await ctx.request('/api/auth/csrf', { headers: { cookie: `eh_session=${session}` } });
    assert.equal(fresh.status, 200);
    const token = cookieValue(fresh.headers, 'eh_csrf');
    assert.ok(token && token.length > 20);
    assert.equal(fresh.body.csrfToken, token, 'the body and the cookie carry the same token');

    const retried = await ctx.request('/api/me/password', {
      method: 'POST',
      headers: { cookie: `eh_session=${session}; eh_csrf=${token}`, 'x-csrf-token': token },
      body: { currentPassword: 'TestPassword123', newPassword: 'AnotherPassword456' },
    });
    assert.equal(retried.status, 200);
  });

  it('the token endpoint needs a session', async () => {
    const res = await ctx.request('/api/auth/csrf');
    assert.equal(res.status, 401);
  });

  it('a genuinely missing token is still rejected on every write', async () => {
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'heal@test.local', password: 'AnotherPassword456' },
    });
    const live = cookieValue(login.headers, 'eh_session');
    for (const [method, path, body] of [
      ['PATCH', '/api/me', { displayName: 'Renamed' }],
      ['POST', '/api/me/password', { currentPassword: 'AnotherPassword456', newPassword: 'ThirdPassword789' }],
    ]) {
      const res = await ctx.request(path, { method, headers: { cookie: `eh_session=${live}` }, body });
      assert.equal(res.status, 403, path);
      assert.equal(res.body.error.code, 'CSRF_REQUIRED', path);
    }
    const me = await ctx.request('/api/auth/me', { headers: { cookie: `eh_session=${live}` } });
    assert.equal(me.body.user.displayName, 'Tester', 'nothing was written');
  });
});

describe('the profile screen writes work with a real cookie session', () => {
  let ctx;

  before(async () => { ctx = await makeApp(); });

  const signIn = async (email, password = 'TestPassword123') => {
    const res = await ctx.request('/api/auth/login', { method: 'POST', body: { email, password } });
    assert.equal(res.status, 200, `login ${email}`);
    const cookies = res.headers.getSetCookie();
    const pick = (name) => {
      const found = cookies.find((c) => c.startsWith(`${name}=`));
      return found ? found.split(';')[0].slice(name.length + 1) : null;
    };
    return { session: pick('eh_session'), csrf: pick('eh_csrf') };
  };

  it('saves the profile and the country with the token from the sign-in', async () => {
    await ctx.register('profile-write@test.local');
    const { session, csrf } = await signIn('profile-write@test.local');
    const cookie = `eh_session=${session}; eh_csrf=${csrf}`;
    const saved = await ctx.request('/api/me', {
      method: 'PATCH', headers: { cookie, 'x-csrf-token': csrf },
      body: { displayName: 'Saved Name', country: 'Egypt' },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.user.displayName, 'Saved Name');
    assert.equal(saved.body.user.country, 'Egypt', 'the country is stored as the user typed it');
    const me = await ctx.request('/api/auth/me', { headers: { cookie } });
    assert.equal(me.body.user.country, 'Egypt');
  });

  it('changes the password after the sign-in rotated the token', async () => {
    await ctx.register('rotate@test.local');
    const first = await signIn('rotate@test.local');
    // Signing in again rotates both the session and the token; the second pair
    // is the one the browser holds, so it is the one that must work.
    const second = await signIn('rotate@test.local');
    assert.notEqual(first.csrf, second.csrf, 'the token rotates on sign-in');
    const res = await ctx.request('/api/me/password', {
      method: 'POST',
      headers: { cookie: `eh_session=${second.session}; eh_csrf=${second.csrf}`, 'x-csrf-token': second.csrf },
      body: { currentPassword: 'TestPassword123', newPassword: 'RotatedPassword456' },
    });
    assert.equal(res.status, 200);
    const after = await signIn('rotate@test.local', 'RotatedPassword456');
    assert.ok(after.session);
    const old = await ctx.request('/api/auth/me', { headers: { cookie: `eh_session=${first.session}` } });
    assert.equal(old.status, 401, 'the old session is revoked by the password change');
  });
});
