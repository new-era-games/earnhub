import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';

describe('email verification and password recovery', () => {
  it('refuses to send a verification email with no provider configured', async () => {
    const ctx = await makeApp();
    const user = await ctx.register('noemail@test.local');
    const res = await ctx.request('/api/auth/verify-email/request', { method: 'POST', token: user.body.token });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'EMAIL_NOT_CONFIGURED');
    const rows = await ctx.db.all('SELECT * FROM email_verifications');
    assert.equal(rows.length, 0);
  });

  it('refuses password recovery with no provider configured', async () => {
    const ctx = await makeApp();
    await ctx.register('reset@test.local');
    const res = await ctx.request('/api/auth/password-reset/request', { method: 'POST', body: { email: 'reset@test.local' } });
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, 'EMAIL_NOT_CONFIGURED');
  });

  it('verifies an email end to end when a transport is available', async () => {
    const ctx = await makeApp({ EMAIL_TRANSPORT: 'memory' });
    const user = await ctx.register('verify@test.local');
    const req = await ctx.request('/api/auth/verify-email/request', { method: 'POST', token: user.body.token });
    assert.equal(req.status, 200);
    const token = ctx.app.ctx.email.outbox.at(-1).text.match(/token=([A-Za-z0-9_-]+)/)[1];
    const confirm = await ctx.request('/api/auth/verify-email/confirm', { method: 'POST', body: { token } });
    assert.equal(confirm.status, 200);
    assert.equal(confirm.body.user.emailVerified, true);
    const again = await ctx.request('/api/auth/verify-email/confirm', { method: 'POST', body: { token } });
    assert.equal(again.status, 400);
  });

  it('resets a password once and invalidates the old one', async () => {
    const ctx = await makeApp({ EMAIL_TRANSPORT: 'memory' });
    await ctx.register('forgot@test.local');
    const req = await ctx.request('/api/auth/password-reset/request', { method: 'POST', body: { email: 'forgot@test.local' } });
    assert.equal(req.status, 200);
    const token = ctx.app.ctx.email.outbox.at(-1).text.match(/token=([A-Za-z0-9_-]+)/)[1];
    const confirm = await ctx.request('/api/auth/password-reset/confirm', { method: 'POST', body: { token, newPassword: 'BrandNewPass123' } });
    assert.equal(confirm.status, 200);
    const oldLogin = await ctx.request('/api/auth/login', { method: 'POST', body: { email: 'forgot@test.local', password: 'TestPassword123' } });
    assert.equal(oldLogin.status, 401);
    const newLogin = await ctx.request('/api/auth/login', { method: 'POST', body: { email: 'forgot@test.local', password: 'BrandNewPass123' } });
    assert.equal(newLogin.status, 200);
    const replay = await ctx.request('/api/auth/password-reset/confirm', { method: 'POST', body: { token, newPassword: 'AnotherPass123' } });
    assert.equal(replay.status, 400);
  });

  it('does not reveal whether an address has an account', async () => {
    const ctx = await makeApp({ EMAIL_TRANSPORT: 'memory' });
    const known = await ctx.request('/api/auth/password-reset/request', { method: 'POST', body: { email: 'nobody@test.local' } });
    assert.equal(known.status, 200);
    assert.match(known.body.message, /If that address has an account/);
  });

  it('rejects an invalid verification token', async () => {
    const ctx = await makeApp({ EMAIL_TRANSPORT: 'memory' });
    const res = await ctx.request('/api/auth/verify-email/confirm', { method: 'POST', body: { token: 'nope' } });
    assert.equal(res.status, 400);
  });
});
