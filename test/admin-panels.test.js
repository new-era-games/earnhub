import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, getPendingBalance } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';
import { computeBalances } from '../src/services/balances.js';

describe('admin panels: ledger, reversal, fraud, providers', () => {
  let ctx; let admin; let user; let rewardEntryId;

  before(async () => {
    ctx = await makeApp({});
    admin = await ctx.makeAdmin();
    const reg = await ctx.register('panel@test.local');
    user = { token: reg.body.token, id: reg.body.user.id };

    await ctx.request('/api/me', { method: 'PATCH', token: user.token, body: { country: 'Egypt' } });
    const tasks = await ctx.request('/api/tasks', { token: user.token });
    const task = tasks.body.tasks.find((t) => !t.completed && t.verification === 'server');
    await ctx.request(`/api/tasks/${task.id}/claim`, {
      method: 'POST', token: user.token, body: { idempotencyKey: 'panel-claim-1' },
    });
    const ledger = await ctx.request('/api/admin/ledger', { token: admin.token });
    rewardEntryId = ledger.body.entries.find((e) => e.kind === 'reward_pending').id;
  });

  it('guards every admin panel endpoint on the server', async () => {
    for (const path of ['/api/admin/ledger', '/api/admin/fraud', '/api/admin/providers', '/api/admin/support/tickets']) {
      const anonymous = await ctx.request(path);
      assert.equal(anonymous.status, 401, path);
      const plain = await ctx.request(path, { token: user.token });
      assert.equal(plain.status, 403, path);
    }
  });

  it('lists every ledger entry with the user it belongs to', async () => {
    const res = await ctx.request('/api/admin/ledger', { token: admin.token });
    assert.equal(res.status, 200);
    assert.ok(res.body.entries.length >= 1);
    assert.equal(res.body.entries[0].email, 'panel@test.local');
    const filtered = await ctx.request('/api/admin/ledger?kind=task_reward', { token: admin.token });
    assert.ok(filtered.body.entries.every((e) => e.kind === 'task_reward'));
  });

  it('refuses a reversal without a written reason', async () => {
    const res = await ctx.request(`/api/admin/ledger/${rewardEntryId}/reverse`, {
      method: 'POST', token: admin.token, body: { reason: 'short' },
    });
    assert.equal(res.status, 400);
    assert.equal(await getPendingBalance(ctx.db, user.id), 20);
  });

  it('reverses a reward, notifies the user and audits the action', async () => {
    const res = await ctx.request(`/api/admin/ledger/${rewardEntryId}/reverse`, {
      method: 'POST', token: admin.token,
      body: { reason: 'Duplicate account confirmed by support' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.reversed, true);
    assert.equal(await getPendingBalance(ctx.db, user.id), 0);

    const balances = await computeBalances(ctx.db, user.id);
    assert.equal(balances.balanced, true);

    const notes = await ctx.request('/api/notifications', { token: user.token });
    assert.ok(notes.body.notifications.some((n) => /reversed/i.test(n.title)));
    assert.ok(notes.body.notifications.some((n) => /Duplicate account/.test(n.body || '')));

    const audit = await ctx.request('/api/admin/audit-log', { token: admin.token });
    assert.ok(audit.body.entries.some((a) => a.action === 'ledger.reverse'));

    const again = await ctx.request(`/api/admin/ledger/${rewardEntryId}/reverse`, {
      method: 'POST', token: admin.token,
      body: { reason: 'Duplicate account confirmed by support' },
    });
    assert.equal(again.body.reversed, false);
    assert.equal(await getPendingBalance(ctx.db, user.id), 0);
  });

  it('refuses to reverse a debit entry', async () => {
    const ledger = await ctx.request('/api/admin/ledger', { token: admin.token });
    const reversal = ledger.body.entries.find((e) => e.amountCents < 0);
    const res = await ctx.request(`/api/admin/ledger/${reversal.id}/reverse`, {
      method: 'POST', token: admin.token, body: { reason: 'trying to reverse a reversal' },
    });
    assert.equal(res.status, 400);
  });

  it('returns fraud alerts filtered by severity', async () => {
    await ctx.db.run(
      `INSERT INTO activity_log (id, user_id, kind, severity, details, ip, created_at)
       VALUES ('act_test_high', ?, 'test_flag', 'high', '{}', '127.0.0.1', ?)`,
      [user.id, new Date().toISOString()],
    );
    const high = await ctx.request('/api/admin/fraud?severity=high', { token: admin.token });
    assert.equal(high.status, 200);
    assert.ok(high.body.alerts.length >= 1);
    assert.ok(high.body.alerts.every((a) => a.severity === 'high'));
  });

  it('reports provider monitoring with reconciliation numbers', async () => {
    const res = await ctx.request('/api/admin/providers', { token: admin.token });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.providers));
    const bitlabs = res.body.providers.find((p) => p.key === 'bitlabs');
    assert.equal(bitlabs.enabled, false);
    assert.equal(res.body.bitlabs.revenue.confirmedCents, 0);
    assert.deepEqual(res.body.bitlabs.discrepancies.creditedWithoutRevenue, []);
  });

  it('reports the platform financial position', async () => {
    const res = await ctx.request('/api/admin/finance', { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.revenue.confirmedCents, 0);
    assert.equal(res.body.margin.available, false);
    assert.match(res.body.margin.reason, /No confirmed provider revenue/);
    assert.ok(res.body.liabilities.totalCents >= 0);
  });
});
