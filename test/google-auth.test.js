import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { makeApp } from './helpers.js';
import { verifyIdToken } from '../src/services/google-auth.js';

// Sign in with Google. Google is the identity provider, so the token has to
// check out on the server before any account is touched, and an account that
// already has a password is never handed over on an email match alone.

const b64url = (bytes) => Buffer.from(bytes).toString('base64')
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function makeSigner() {
  const pair = await webcrypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256',
  }, true, ['sign', 'verify']);
  const jwk = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    kid: 'test-key-1',
    jwks: { keys: [{ kty: jwk.kty, n: jwk.n, e: jwk.e, kid: 'test-key-1', alg: 'RS256', use: 'sig' }] },
    async sign(claims) {
      const header = b64url(Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-key-1', typ: 'JWT' })));
      const body = b64url(Buffer.from(JSON.stringify(claims)));
      const sig = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey,
        Buffer.from(`${header}.${body}`));
      return `${header}.${body}.${b64url(new Uint8Array(sig))}`;
    },
  };
}

const claimsFor = (over = {}) => ({
  iss: 'https://accounts.google.com', aud: 'test-client-id', sub: 'google-sub-1',
  email: 'new-person@test.local', email_verified: true, name: 'New Person',
  exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000), ...over,
});

describe('google identity token', () => {
  let signer;
  before(async () => { signer = await makeSigner(); });

  it('accepts a correctly signed token and reads only the identity fields', async () => {
    const token = await signer.sign(claimsFor());
    const id = await verifyIdToken(token, { clientId: 'test-client-id', jwks: signer.jwks });
    assert.equal(id.email, 'new-person@test.local');
    assert.equal(id.sub, 'google-sub-1');
    assert.equal(id.emailVerified, true);
  });

  it('refuses another audience, an expired token and a wrong signature', async () => {
    const otherAud = await signer.sign(claimsFor({ aud: 'someone-else' }));
    await assert.rejects(() => verifyIdToken(otherAud, { clientId: 'test-client-id', jwks: signer.jwks }));

    const expired = await signer.sign(claimsFor({ exp: Math.floor(Date.now() / 1000) - 10 }));
    await assert.rejects(() => verifyIdToken(expired, { clientId: 'test-client-id', jwks: signer.jwks }));

    const good = await signer.sign(claimsFor());
    const [h, b] = good.split('.');
    const tampered = `${h}.${b}.${b64url(Buffer.from('not-a-signature'))}`;
    await assert.rejects(() => verifyIdToken(tampered, { clientId: 'test-client-id', jwks: signer.jwks }));
  });

  it('refuses a token from an unexpected issuer and an unverified email', async () => {
    const badIss = await signer.sign(claimsFor({ iss: 'https://evil.example' }));
    await assert.rejects(() => verifyIdToken(badIss, { clientId: 'test-client-id', jwks: signer.jwks }));

    const unverified = await signer.sign(claimsFor({ email_verified: false }));
    await assert.rejects(
      () => verifyIdToken(unverified, { clientId: 'test-client-id', jwks: signer.jwks }),
      (err) => [err.body?.code, err.code, err.message].includes('GOOGLE_EMAIL_UNVERIFIED'),
    );
  });
});

describe('google sign-in routes', () => {
  it('is off, and says so, when the client id and secret are missing', async () => {
    const ctx = await makeApp();
    const available = await ctx.request('/api/auth/google/available');
    assert.equal(available.status, 200);
    assert.equal(available.body.enabled, false);
    const start = await ctx.request('/api/auth/google/start');
    assert.equal(start.status, 503);
  });

  it('sends the browser to Google with a state cookie when it is configured', async () => {
    const ctx = await makeApp({
      GOOGLE_CLIENT_ID: 'test-client-id', GOOGLE_CLIENT_SECRET: 'test-secret',
      GOOGLE_REDIRECT_URI: 'https://staging.example/api/auth/google/callback',
    });
    const available = await ctx.request('/api/auth/google/available');
    assert.equal(available.body.enabled, true);
    const start = await ctx.request('/api/auth/google/start');
    assert.equal(start.status, 302);
    const location = start.headers.get('location');
    assert.ok(location.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'));
    const url = new URL(location);
    assert.equal(url.searchParams.get('client_id'), 'test-client-id');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://staging.example/api/auth/google/callback');
    assert.ok(url.searchParams.get('state'));
    assert.match(start.headers.get('set-cookie') || '', /eh_google_state=/);
  });

  it('refuses a callback that did not start in this browser', async () => {
    const ctx = await makeApp({
      GOOGLE_CLIENT_ID: 'test-client-id', GOOGLE_CLIENT_SECRET: 'test-secret',
    });
    const res = await ctx.request('/api/auth/google/callback?code=abc&state=made-up');
    assert.equal(res.status, 401);
  });
});

describe('google account handling', () => {
  it('creates an account for a new email, with no usable password', async () => {
    const ctx = await makeApp();
    const { signInWithGoogle } = await import('../src/services/google-auth.js');
    const result = await signInWithGoogle(ctx, {
      sub: 'google-sub-new', email: 'brand-new@test.local', emailVerified: true, name: 'Brand New', picture: null,
    }, { ip: '203.0.113.9' });
    assert.equal(result.created, true);
    assert.equal(result.user.email, 'brand-new@test.local');
    assert.ok(result.token, 'a session is created');
    const row = await ctx.db.get('SELECT google_sub, email_verified FROM users WHERE id = ?', [result.user.id]);
    assert.equal(row.google_sub, 'google-sub-new');
    assert.equal(Number(row.email_verified), 1);
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'brand-new@test.local', password: 'WrongPassword123' },
    });
    assert.equal(login.status, 401, 'the placeholder password cannot be used to sign in');
  });

  it('refuses to take over an account that already has a password', async () => {
    const ctx = await makeApp();
    const existing = await ctx.register('has-password@test.local');
    const { signInWithGoogle } = await import('../src/services/google-auth.js');
    await assert.rejects(
      () => signInWithGoogle(ctx, {
        sub: 'google-sub-takeover', email: 'has-password@test.local', emailVerified: true, name: 'Someone', picture: null,
      }, { ip: '203.0.113.10' }),
      (err) => [err.body?.code, err.code, err.message].includes('GOOGLE_LINK_REQUIRES_PASSWORD'),
    );
    const row = await ctx.db.get('SELECT google_sub FROM users WHERE id = ?', [existing.body.user.id]);
    assert.equal(row.google_sub, null, 'nothing was linked');
    const flag = await ctx.db.get(
      "SELECT kind FROM activity_log WHERE user_id = ? AND kind = 'google_link_refused'", [existing.body.user.id],
    );
    assert.ok(flag, 'the refusal is on the record');
  });
});
