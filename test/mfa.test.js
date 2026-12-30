import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve } from './helpers.js';
import { totpAt, verifyTotp, generateTotpSecret, hashRecoveryCode } from '../src/services/mfa.js';

const nowCounter = () => Math.floor(Date.now() / 30000);

describe('TOTP: the maths an authenticator app expects', () => {
  it('matches the RFC 6238 test vector for SHA-1 at T=59s', async () => {
    // RFC 6238 appendix B: secret "12345678901234567890" (ASCII) → base32
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    assert.equal(await totpAt(secret, 1), '287082');
  });

  it('accepts the current step and one step either side, and nothing else', async () => {
    const secret = generateTotpSecret();
    const counter = nowCounter();
    const current = await totpAt(secret, counter);
    assert.equal(await verifyTotp(secret, current), true);
    assert.equal(await verifyTotp(secret, await totpAt(secret, counter - 1)), true);
    assert.equal(await verifyTotp(secret, await totpAt(secret, counter + 1)), true);
    assert.equal(await verifyTotp(secret, await totpAt(secret, counter + 5)), false);
    assert.equal(await verifyTotp(secret, '000000'), false);
    assert.equal(await verifyTotp(secret, 'abc'), false);
  });
});

describe('admin MFA: enrolment, enforcement on money, recovery codes', () => {
  let ctx; let adminToken; let adminId; let secret; let recoveryCodes;

  before(async () => {
    ctx = await makeApp({ WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    adminId = admin.user.id;
  });

  it('is off until the admin proves the app works', async () => {
    const status = await ctx.request('/api/admin/mfa/status', { token: adminToken });
    assert.equal(status.body.enabled, false);

    const enrol = await ctx.request('/api/admin/mfa/enrol', { method: 'POST', token: adminToken });
    assert.equal(enrol.status, 200);
    secret = enrol.body.secret;
    recoveryCodes = enrol.body.recoveryCodes;
    assert.equal(recoveryCodes.length, 8);
    assert.match(enrol.body.otpauthUri, /^otpauth:\/\/totp\//);

    const still = await ctx.request('/api/admin/mfa/status', { token: adminToken });
    assert.equal(still.body.enabled, false, 'enrolment alone does not enable it');

    const wrong = await ctx.request('/api/admin/mfa/confirm', { method: 'POST', token: adminToken, body: { code: '000000' } });
    assert.equal(wrong.status, 401);

    const ok = await ctx.request('/api/admin/mfa/confirm', {
      method: 'POST', token: adminToken, body: { code: await totpAt(secret, nowCounter()) },
    });
    assert.equal(ok.status, 200);
    const enabled = await ctx.request('/api/admin/mfa/status', { token: adminToken });
    assert.equal(enabled.body.enabled, true);
    assert.equal(enabled.body.unusedRecoveryCodes, 8);
  });

  it('a money action without a code is refused once MFA is on', async () => {
    const noCode = await ctx.request('/api/admin/finance/reserve', {
      method: 'POST', token: adminToken,
      body: { amountCents: 10000, direction: 'in', reason: 'owner funding' },
    });
    assert.equal(noCode.status, 401);
    const reserve = await ctx.db.get('SELECT COUNT(*) AS c FROM platform_reserve_movements');
    assert.equal(Number(reserve.c), 0, 'nothing was recorded');
  });

  it('a valid code lets it through, a wrong one does not', async () => {
    const bad = await ctx.request('/api/admin/finance/reserve', {
      method: 'POST', token: adminToken, headers: { 'x-mfa-code': '123456' },
      body: { amountCents: 10000, direction: 'in', reason: 'owner funding' },
    });
    assert.equal(bad.status, 401);

    const good = await ctx.request('/api/admin/finance/reserve', {
      method: 'POST', token: adminToken, headers: { 'x-mfa-code': await totpAt(secret, nowCounter()) },
      body: { amountCents: 10000, direction: 'in', reason: 'owner funding' },
    });
    assert.equal(good.status, 200);
    assert.equal(good.body.reserveCents, 10000);
  });

  it('a recovery code works once and is then dead', async () => {
    const code = recoveryCodes[0];
    const first = await ctx.request('/api/admin/finance/reserve', {
      method: 'POST', token: adminToken, headers: { 'x-mfa-code': code },
      body: { amountCents: 500, direction: 'in', reason: 'second funding' },
    });
    assert.equal(first.status, 200);

    const second = await ctx.request('/api/admin/finance/reserve', {
      method: 'POST', token: adminToken, headers: { 'x-mfa-code': code },
      body: { amountCents: 500, direction: 'in', reason: 'replay the recovery code' },
    });
    assert.equal(second.status, 401, 'a used recovery code cannot be replayed');

    const status = await ctx.request('/api/admin/mfa/status', { token: adminToken });
    assert.equal(status.body.unusedRecoveryCodes, 7);
  });

  it('recovery codes are stored hashed, never in clear', async () => {
    const rows = await ctx.db.all('SELECT code_hash FROM admin_recovery_codes WHERE user_id = ?', [adminId]);
    const hashes = rows.map((r) => r.code_hash);
    assert.equal(hashes.length, 8);
    for (const code of recoveryCodes) {
      assert.ok(hashes.includes(await hashRecoveryCode(code)), 'every stored row is the hash of a real code');
      assert.ok(!hashes.includes(code), 'no code is stored in clear');
    }
  });

  it('turning MFA off needs a valid code', async () => {
    const noCode = await ctx.request('/api/admin/mfa/disable', { method: 'POST', token: adminToken });
    assert.equal(noCode.status, 401);
    const off = await ctx.request('/api/admin/mfa/disable', {
      method: 'POST', token: adminToken, headers: { 'x-mfa-code': await totpAt(secret, nowCounter()) },
    });
    assert.equal(off.status, 200);
    const status = await ctx.request('/api/admin/mfa/status', { token: adminToken });
    assert.equal(status.body.enabled, false);
  });
});
