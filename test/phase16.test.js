import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_HTML } from '../src/client-html.js';
import { CONTENT_SECURITY_POLICY } from '../src/csp.js';
import { makeApp } from './helpers.js';
import { build } from '../scripts/build-client.mjs';

describe('Phase 1.6: same-origin auth and CSP', () => {
  it('the shipped client keeps no token in the browser', () => {
    // The only browser storage the client may touch is the interface language
    // preference, which is not a credential. Anything else is a failure.
    const storedKeys = [...CLIENT_HTML.matchAll(/localStorage\.(?:set|get|remove)Item\('([^']*)'/g)]
      .map((m) => m[1]);
    assert.deepEqual([...new Set(storedKeys)].filter((k) => k !== 'earnhub.lang'), [],
      'client must store nothing but the interface language');
    assert.equal(/sessionStorage/.test(CLIENT_HTML), false, 'client must not touch sessionStorage');
    assert.equal(/authorization/i.test(CLIENT_HTML), false, 'client must not send an Authorization header');
    assert.equal(/Bearer/i.test(CLIENT_HTML), false, 'client must not use bearer tokens');
    assert.equal(CLIENT_HTML.includes("eh_token"), false, 'client must not store a session token');
  });

  it('the client only talks to its own origin', () => {
    assert.equal(CLIENT_HTML.includes('workers.dev'), false, 'client must not hard-code a cross-site API host');
    assert.match(CLIENT_HTML, /apiBase:\s*''/);
    assert.match(CLIENT_HTML, /credentials:\s*'same-origin'/);
  });

  it('ships a strict CSP with hashed inline scripts and no unsafe script-src', () => {
    assert.match(CONTENT_SECURITY_POLICY, /default-src 'self'/);
    assert.match(CONTENT_SECURITY_POLICY, /script-src 'self' 'sha256-/);
    assert.equal(/script-src[^;]*unsafe-inline/.test(CONTENT_SECURITY_POLICY), false);
    assert.equal(/script-src[^;]*unsafe-eval/.test(CONTENT_SECURITY_POLICY), false);
    assert.match(CONTENT_SECURITY_POLICY, /frame-ancestors 'none'/);
    assert.match(CONTENT_SECURITY_POLICY, /base-uri 'none'/);
    assert.match(CONTENT_SECURITY_POLICY, /object-src 'none'/);
    assert.match(CONTENT_SECURITY_POLICY, /connect-src 'self'/);
  });

  it('the Pages headers file carries the same policy', () => {
    const { csp } = build();
    assert.equal(csp, CONTENT_SECURITY_POLICY);
    const headers = readFileSync(new URL('../dist/_headers', import.meta.url), 'utf8');
    assert.ok(headers.includes(`Content-Security-Policy: ${csp}`));
    assert.match(headers, /X-Content-Type-Options: nosniff/);
  });

  it('the Worker entry wires the CSP header onto the app document', () => {
    const worker = readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8');
    assert.match(worker, /import \{ CONTENT_SECURITY_POLICY \} from '\.\/csp\.js'/);
    assert.match(worker, /'content-security-policy': CONTENT_SECURITY_POLICY/);
    assert.match(worker, /'x-frame-options': 'DENY'/);
    assert.match(worker, /'x-content-type-options': 'nosniff'/);
    assert.match(worker, /COOKIE_SAMESITE: env\.COOKIE_SAMESITE \|\| 'Lax'/);
  });

  it('session cookies are HttpOnly, Secure and SameSite=Lax by default', async () => {
    const ctx = await makeApp({ COOKIE_SECURE: 'true' });
    const res = await ctx.register('csp@test.local', { country: 'Egypt' });
    const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const session = cookies.find((c) => c.startsWith('eh_session='));
    assert.ok(session, 'expected a session cookie');
    assert.match(session, /HttpOnly/i);
    assert.match(session, /Secure/i);
    assert.match(session, /SameSite=Lax/i);
    assert.equal(/SameSite=None/i.test(session), false);
  });
});
