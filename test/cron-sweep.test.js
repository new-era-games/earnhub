import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve } from './helpers.js';
import { runScheduledSweep } from '../src/services/cron.js';

describe('the periodic sweep alerts, and never moves money', () => {
  let ctx; let admin; let adminToken;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    admin = await ctx.makeAdmin();
    adminToken = admin.token;
  });

  it('raises one due alert for a withdrawal whose date has arrived, and no duplicates', async () => {
    const u = await ctx.register('sweep@test.local');
    await fundReserve(ctx.db, 100000, 'funding');
    await ctx.db.run(
      `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ['le_sw1', u.body.user.id, 'admin_adjustment', 2000, 'USD', null, null, 'adj-sw1', 'test', 'test', new Date().toISOString()],
    );
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 1000, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 201);
    const id = created.body.withdrawal.id;

    const future = await runScheduledSweep(ctx.db, { now: new Date() });
    assert.equal(future.dueWithdrawals, 0, 'not due yet, nothing to alert');

    await ctx.db.run('UPDATE withdrawal_requests SET due_at = ? WHERE id = ?',
      [new Date(Date.now() - 3600000).toISOString(), id]);
    const first = await runScheduledSweep(ctx.db, { now: new Date() });
    assert.equal(first.dueWithdrawals, 1);

    const second = await runScheduledSweep(ctx.db, { now: new Date() });
    const notes = await ctx.request('/api/notifications', { token: adminToken });
    const due = (notes.body.notifications || []).filter((n) => n.title.startsWith('Withdrawal is due'));
    assert.equal(due.length, 1, 'the same withdrawal does not alert twice in one day');
    assert.equal(second.dueWithdrawals, 1, 'it still reports the state');
  });

  it('alerts on a coverage shortfall and on an open reversal claim', async () => {
    const u = await ctx.register('sweep2@test.local');
    await ctx.db.run(
      `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ['le_sw2', u.body.user.id, 'admin_adjustment', 5000000, 'USD', null, null, 'adj-sw2', 'test', 'test', new Date().toISOString()],
    );
    await ctx.db.run(
      `INSERT INTO provider_claims (id, user_id, provider, transaction_id, amount_cents, kind, status, note, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      ['clm_sw1', u.body.user.id, 'offerwallgg', 'sw-tx-1', 500, 'reversal_after_payout', 'open', 'test', new Date().toISOString()],
    );
    const res = await runScheduledSweep(ctx.db, { now: new Date() });
    assert.equal(res.coverageAlert, true);
    assert.equal(res.openClaims, 1);
    const notes = await ctx.request('/api/notifications', { token: adminToken });
    const titles = (notes.body.notifications || []).map((n) => n.title);
    assert.ok(titles.some((x) => x.startsWith('Coverage shortfall')));
    assert.ok(titles.some((x) => x.startsWith('Provider reversed')));
  });

  it('the sweep changes no balance and approves nothing', async () => {
    const before = await ctx.request('/api/admin/finance/overview', { token: adminToken });
    await runScheduledSweep(ctx.db, { now: new Date() });
    const after = await ctx.request('/api/admin/finance/overview', { token: adminToken });
    assert.deepEqual(before.body.coverage, after.body.coverage);
    const approved = await ctx.db.get("SELECT COUNT(*) AS c FROM withdrawal_requests WHERE status != 'requested'");
    assert.equal(Number(approved.c), 0, 'nothing was approved or paid by the sweep');
  });
});
