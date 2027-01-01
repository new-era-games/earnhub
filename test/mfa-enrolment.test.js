import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { totpAt, hashRecoveryCode } from '../src/services/mfa.js';

const counterNow = () => Math.floor(Date.now() / 1000 / 30);

describe('admin MFA: enrolment, second factor and recovery, without lockout', () => {
  let ctx;
  let admin;
  let secret;
  let recoveryCodes;

  before(async () => {
    ctx = await makeApp();
    admin = await ctx.makeAdmin('mfa-admin@test.local');
  });

  it('starts disabled, and an admin who never enrolled is never asked for a code', async () => {
    const status = await ctx.request('/api/admin/mfa/status', { token: admin.token });
    assert.equal(status.status, 200);
    assert.equal(status.body.enabled, false);
    assert.equal(status.body.unusedRecoveryCodes, 0);

    // A sensitive action goes through with no second factor while MFA is off.
    const settings = await ctx.request('/api/admin/settings', {
      method: 'POST', token: admin.token, body: { minWithdrawalCents: 600 },
    });
    assert.equal(settings.status, 200);
  });

  it('enrolment returns a secret, an otpauth URI and recovery codes, and enables nothing yet', async () => {
    const enrol = await ctx.request('/api/admin/mfa/enrol', { method: 'POST', token: admin.token });
    assert.equal(enrol.status, 200);
    assert.match(enrol.body.secret, /^[A-Z2-7]{16,}$/);
    assert.match(enrol.body.otpauthUri, /^otpauth:\/\/totp\//);
    assert.equal(enrol.body.recoveryCodes.length, 8);
    secret = enrol.body.secret;
    recoveryCodes = enrol.body.recoveryCodes;

    const status = await ctx.request('/api/admin/mfa/status', { token: admin.token });
    assert.equal(status.body.enabled, false, 'nothing is enabled until a code proves the app');
    assert.equal(status.body.unusedRecoveryCodes, 8);
  });

  it('a wrong code does not enable MFA and does not lock the account', async () => {
    const wrong = await ctx.request('/api/admin/mfa/confirm', {
      method: 'POST', token: admin.token, body: { code: '000000' },
    });
    assert.equal(wrong.status, 401);
    const status = await ctx.request('/api/admin/mfa/status', { token: admin.token });
    assert.equal(status.body.enabled, false);
    // Still able to work: no second factor is required yet.
    const settings = await ctx.request('/api/admin/settings', {
      method: 'POST', token: admin.token, body: { minWithdrawalCents: 600 },
    });
    assert.equal(settings.status, 200);
  });

  it('a valid code enables it, and then a sensitive action demands a code', async () => {
    const code = await totpAt(secret, counterNow());
    const confirm = await ctx.request('/api/admin/mfa/confirm', {
      method: 'POST', token: admin.token, body: { code },
    });
    assert.equal(confirm.status, 200);
    assert.equal(confirm.body.enabled, true);

    const without = await ctx.request('/api/admin/settings', {
      method: 'POST', token: admin.token, body: { minWithdrawalCents: 600 },
    });
    assert.equal(without.status, 401);
    assert.match(without.body.error.message, /authenticator code/);

    const fresh = await totpAt(secret, counterNow());
    const withCode = await ctx.request('/api/admin/settings', {
      method: 'POST', token: admin.token, body: { minWithdrawalCents: 600 },
      headers: { 'x-mfa-code': fresh },
    });
    assert.equal(withCode.status, 200);
  });

  it('a recovery code works exactly once', async () => {
    const code = recoveryCodes[0];
    const first = await ctx.request('/api/admin/settings', {
      method: 'POST', token: admin.token, body: { minWithdrawalCents: 600 },
      headers: { 'x-mfa-code': code },
    });
    assert.equal(first.status, 200);

    const second = await ctx.request('/api/admin/settings', {
      method: 'POST', token: admin.token, body: { minWithdrawalCents: 600 },
      headers: { 'x-mfa-code': code },
    });
    assert.equal(second.status, 401);

    const status = await ctx.request('/api/admin/mfa/status', { token: admin.token });
    assert.equal(status.body.unusedRecoveryCodes, 7);
  });

  it('recovery codes are stored hashed, never as typed text', async () => {
    const rows = await ctx.db.all('SELECT code_hash FROM admin_recovery_codes');
    assert.ok(rows.length >= 7);
    for (const row of rows) {
      assert.match(row.code_hash, /^[0-9a-f]{64}$/);
      assert.equal(recoveryCodes.includes(row.code_hash), false);
    }
    // A code we still hold hashes to one of the stored rows, and the row holds
    // the hash, not the code.
    const hashed = await hashRecoveryCode(recoveryCodes[1]);
    assert.ok(rows.some((r) => r.code_hash === hashed), 'the stored row is the hash of a real code');
  });

  it('a wrong code is refused with its own error code, not as a dead session', async () => {
    const wrong = await ctx.request('/api/admin/mfa/disable', {
      method: 'POST', token: admin.token, headers: { 'x-mfa-code': '000000' },
    });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, 'MFA_INVALID');
    const still = await ctx.request('/api/admin/mfa/status', { token: admin.token });
    assert.equal(still.body.enabled, true, 'the factor is still on');
  });

  it('turning MFA off needs a valid factor and then stops asking for one', async () => {
    const denied = await ctx.request('/api/admin/mfa/disable', { method: 'POST', token: admin.token });
    assert.equal(denied.status, 401);
    // Its own code, so the panel can tell "retype your code" from "you are signed out".
    assert.equal(denied.body.error.code, 'MFA_REQUIRED');

    const code = await totpAt(secret, counterNow());
    const off = await ctx.request('/api/admin/mfa/disable', {
      method: 'POST', token: admin.token, headers: { 'x-mfa-code': code },
    });
    assert.equal(off.status, 200);
    assert.equal(off.body.enabled, false);

    const status = await ctx.request('/api/admin/mfa/status', { token: admin.token });
    assert.equal(status.body.enabled, false);
    assert.equal(status.body.unusedRecoveryCodes, 0, 'codes are cleared with the factor');

    const settings = await ctx.request('/api/admin/settings', {
      method: 'POST', token: admin.token, body: { minWithdrawalCents: 600 },
    });
    assert.equal(settings.status, 200);
  });

  it('one admin enabling MFA does not lock another admin out', async () => {
    const second = await ctx.register('mfa-second@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'super_admin' WHERE id = ?", [second.body.user.id]);
    const login = await ctx.request('/api/auth/login', {
      method: 'POST', body: { email: 'mfa-second@test.local', password: 'TestPassword123' },
    });
    const settings = await ctx.request('/api/admin/settings', {
      method: 'POST', token: login.body.token, body: { minWithdrawalCents: 600 },
    });
    assert.equal(settings.status, 200);
  });
});
