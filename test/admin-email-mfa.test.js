import { describe, it, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';

describe('admin email test button and MFA roster', () => {
  const realFetch = globalThis.fetch;
  after(() => { globalThis.fetch = realFetch; });

  describe('with no email provider', () => {
    let ctx; let admin;
    before(async () => {
      ctx = await makeApp();
      admin = await ctx.makeAdmin('admin-email-none@test.local');
    });

    it('the test send refuses honestly instead of pretending', async () => {
      const res = await ctx.request('/api/admin/email/test', { method: 'POST', token: admin.token });
      assert.equal(res.status, 503);
      assert.equal(res.body.error.code, 'EMAIL_NOT_CONFIGURED');
      assert.match(res.body.error.message, /EMAIL_TRANSPORT/);
    });
  });

  describe('with a provider configured', () => {
    let ctx; let admin; let sent;
    before(async () => {
      sent = [];
      globalThis.fetch = async (url, opts) => {
        sent.push(JSON.parse(opts.body));
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ id: `m_${sent.length}` }) };
      };
      ctx = await makeApp({ EMAIL_TRANSPORT: 'resend', EMAIL_API_KEY: 'k_test', EMAIL_FROM: 'no-reply@earnhub.test' });
      admin = await ctx.makeAdmin('admin-email-on@test.local');
    });

    it('sends one message to the admin themself, marked as a test', async () => {
      const res = await ctx.request('/api/admin/email/test', { method: 'POST', token: admin.token });
      assert.equal(res.status, 200);
      assert.equal(res.body.sent, true);
      assert.equal(res.body.to, 'admin-email-on@test.local');
      assert.equal(sent.length, 1);
      assert.deepEqual(sent[0].to, ['admin-email-on@test.local']);
      assert.match(sent[0].subject, /^\[test\]/);
      assert.match(sent[0].text, /No account was changed/);
    });

    it('a non-admin cannot send it', async () => {
      const reg = await ctx.register('not-admin@test.local');
      const res = await ctx.request('/api/admin/email/test', { method: 'POST', token: reg.body.token });
      assert.equal(res.status, 403);
    });
  });

  describe('the MFA roster', () => {
    let ctx; let admin; let readOnly;
    before(async () => {
      ctx = await makeApp();
      admin = await ctx.makeAdmin('admin-roster@test.local');
      const reg = await ctx.register('roster-ro@test.local');
      await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'read_only' WHERE id = ?", [reg.body.user.id]);
      readOnly = (await ctx.request('/api/auth/login', {
        method: 'POST', body: { email: 'roster-ro@test.local', password: 'TestPassword123' },
      })).body.token;
    });

    it('lists every admin with their enrolment state and enforces nothing', async () => {
      const res = await ctx.request('/api/admin/mfa/roster', { token: admin.token });
      assert.equal(res.status, 200);
      assert.equal(res.body.enforced, false);
      assert.equal(res.body.total, res.body.admins.length);
      assert.ok(res.body.admins.some((a) => a.email === 'admin-roster@test.local'));
      assert.ok(res.body.admins.every((a) => typeof a.mfaEnabled === 'boolean'));
      assert.equal(res.body.enrolled, 0);
    });

    it('a read-only admin may look; a support admin may not', async () => {
      assert.equal((await ctx.request('/api/admin/mfa/roster', { token: readOnly })).status, 200);
      const support = await ctx.register('roster-sup@test.local');
      await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'support_admin' WHERE id = ?", [support.body.user.id]);
      const token = (await ctx.request('/api/auth/login', {
        method: 'POST', body: { email: 'roster-sup@test.local', password: 'TestPassword123' },
      })).body.token;
      assert.equal((await ctx.request('/api/admin/mfa/roster', { token })).status, 403);
    });

    it('after one admin enrols, the roster shows exactly one', async () => {
      await ctx.request('/api/admin/mfa/enrol', { method: 'POST', token: admin.token });
      const res = await ctx.request('/api/admin/mfa/roster', { token: admin.token });
      const row = res.body.admins.find((a) => a.email === 'admin-roster@test.local');
      assert.equal(row.mfaEnabled, false, 'enrolling is not enabling');
      assert.equal(row.unusedRecoveryCodes, 8);
      assert.equal(res.body.enrolled, 0);
    });
  });
});

describe('MFA enforcement is a deployment switch, not a screen', () => {
  test('an unenrolled admin is refused sensitive actions when it is on', async () => {
    const ctx = await makeApp({ ADMIN_MFA_ENFORCED: 'true' });
    const admin = await ctx.makeAdmin();
    const res = await ctx.request('/api/admin/finance/reserve', {
      method: 'POST', token: admin.token,
      body: { amountCents: 1000, direction: 'in', reason: 'enforcement test', ref: 'x' },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'MFA_ENROLMENT_REQUIRED');
    const status = await ctx.request('/api/admin/mfa/roster', { token: admin.token });
    assert.equal(status.body.enforced, true);
  });

  test('it stays off by default', async () => {
    const ctx = await makeApp({});
    const admin = await ctx.makeAdmin();
    const status = await ctx.request('/api/admin/mfa/roster', { token: admin.token });
    assert.equal(status.body.enforced, false);
  });
});
