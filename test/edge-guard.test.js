import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { guardRequest } from '../src/http/app.js';

// The app is served from a *.pages.dev subdomain, which is not a zone this
// account owns, so a Cloudflare custom WAF rule cannot be attached to it. These
// are the same checks at the edge of the app: they refuse only what a real
// client never sends, and every normal request still goes through.
describe('edge guard: scanner paths, odd methods and oversized bodies', () => {
  let ctx;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0' });
  });

  const raw = (path, init) => ctx.app.fetch(new Request(`https://earnhub.test${path}`, init));

  it('answers a scanner path with a plain 404', async () => {
    for (const path of ['/.env', '/.git/config', '/wp-login.php', '/phpmyadmin/index.php', '/xmlrpc.php']) {
      const res = await raw(path);
      assert.equal(res.status, 404, `${path} is refused`);
      const body = await res.json();
      assert.equal(body.error.code, 'NOT_FOUND');
    }
  });

  it('refuses path traversal in either encoding', async () => {
    assert.equal((await raw('/api/../../etc/passwd')).status, 404);
    assert.equal((await raw('/api/%2e%2e/%2e%2e/etc/passwd')).status, 404);
    assert.equal((await raw('/api/wallet%00.json')).status, 404);
  });

  it('refuses a method the app does not serve', async () => {
    const res = await raw('/api/wallet', { method: 'PUT' });
    assert.equal(res.status, 405);
    assert.match(res.headers.get('allow') || '', /GET/);
  });

  it('refuses a body larger than the cap before reading it', async () => {
    const res = await raw('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(300 * 1024) },
      body: '{}',
    });
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error.code, 'PAYLOAD_TOO_LARGE');
  });

  it('carries the same protections on API answers as on the page', async () => {
    const res = await raw('/api/providers');
    assert.equal(res.headers.get('strict-transport-security'), 'max-age=63072000; includeSubDomains');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  it('the same guard covers paths the app shell would answer', () => {
    // The Worker serves the client for anything outside /api/, so the guard has
    // to run before that branch or a scanner gets the app shell and a 200.
    const res = guardRequest(new Request('https://earnhub.test/.env'), new URL('https://earnhub.test/.env'));
    assert.equal(res.status, 404);
    const normal = guardRequest(new Request('https://earnhub.test/'), new URL('https://earnhub.test/'));
    assert.equal(normal, null, 'the page itself is not a scanner path');
  });

  it('leaves every normal request alone', async () => {
    const reg = await ctx.register('guard@test.local');
    assert.equal(reg.status, 201);
    const wallet = await raw('/api/wallet', { headers: { authorization: `Bearer ${reg.body.token}` } });
    assert.equal(wallet.status, 200);
    const login = await raw('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'guard@test.local', password: 'Str0ng-Passw0rd!2026' }),
    });
    assert.ok([200, 401].includes(login.status), 'a normal sign-in is not blocked by the guard');
    const notFound = await raw('/api/nope');
    assert.equal(notFound.status, 404, 'an unknown API path is still a normal 404');
    assert.match((await notFound.json()).error.message, /No route for GET \/api\/nope/);
  });
});
