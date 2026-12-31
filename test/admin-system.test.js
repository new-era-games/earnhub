import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';

// When something looks wrong, the operator needs the facts a shell would give:
// which migrations this database has, what the flags are, how many rows exist.
// The answer must never carry a secret.
describe('admin system panel', () => {
  let ctx; let admin; let readOnly; let support;

  before(async () => {
    ctx = await makeApp({ WITHDRAWALS_ENABLED: 'false', MIN_WITHDRAWAL_CENTS: '600' });
    admin = await ctx.makeAdmin();
    const role = async (email, r) => {
      const reg = await ctx.register(email);
      await ctx.db.run("UPDATE users SET role = 'admin', admin_role = ? WHERE id = ?", [r, reg.body.user.id]);
      return (await ctx.request('/api/auth/login', { method: 'POST', body: { email, password: 'TestPassword123' } })).body.token;
    };
    readOnly = await role('sys-ro@test.local', 'read_only');
    support = await role('sys-sup@test.local', 'support_admin');
  });

  it('reports migrations, flags, counts and providers, and no secret', async () => {
    const res = await ctx.request('/api/admin/system', { token: admin.token });
    assert.equal(res.status, 200);
    assert.ok(res.body.migrations.length >= 17, 'every migration is listed');
    assert.equal(res.body.migrations.at(-1).version >= 17, true);
    assert.equal(res.body.withdrawalsEnabled, false);
    assert.equal(res.body.settings.minWithdrawalCents, 600);
    assert.ok(res.body.counts.users >= 3);
    assert.ok(Array.isArray(res.body.providers));
    const text = JSON.stringify(res.body);
    for (const secret of ['secret', 'password', 'token', 'apiKey', 'hash']) {
      assert.equal(new RegExp(secret, 'i').test(text), false, `the answer must not mention ${secret}`);
    }
  });

  it('a read-only admin may look; a support admin may not', async () => {
    assert.equal((await ctx.request('/api/admin/system', { token: readOnly })).status, 200);
    assert.equal((await ctx.request('/api/admin/system', { token: support })).status, 403);
  });

  it('a normal user and no session are refused', async () => {
    const u = await ctx.register('sys-user@test.local');
    assert.equal((await ctx.request('/api/admin/system', { token: u.body.token })).status, 403);
    assert.equal((await ctx.request('/api/admin/system')).status, 401);
  });
});
