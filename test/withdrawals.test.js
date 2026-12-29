import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';

describe('withdrawals: refused until a payout provider exists', () => {
  it('refuses when the feature is disabled and writes nothing', async () => {
    const ctx = await makeApp();
    const user = await ctx.register('nopay@test.local');
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.body.token,
      body: { amountCents: 100, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'WITHDRAWALS_DISABLED');
    const rows = await ctx.db.all('SELECT * FROM withdrawal_requests');
    assert.equal(rows.length, 0);
  });
});

describe('withdrawals with the flag enabled (ledger mechanics only)', () => {
  let ctx; let token; let userId; let adminToken; let balanceBefore;

  before(async () => {
    ctx = await makeApp({ WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100' });
    const user = await ctx.register('payer@test.local');
    token = user.body.token;
    userId = user.body.user.id;
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: adminToken,
      body: { userId, amountCents: 1000, reason: 'Test funding', idempotencyKey: 'fund-1' },
    });
    balanceBefore = await getBalance(ctx.db, userId);
  });

  it('rejects an amount under the minimum', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 50, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 400);
  });

  it('rejects an amount above the balance', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 99999, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'INSUFFICIENT_FUNDS');
  });

  it('creates a request and reserves the funds in the ledger', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 300, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.withdrawal.status, 'pending_review');
    assert.equal(await getBalance(ctx.db, userId), balanceBefore - 300);
    const hold = await ctx.db.get("SELECT * FROM ledger_entries WHERE kind = 'withdrawal_hold' AND user_id = ?", [userId]);
    assert.equal(Number(hold.amount_cents), -300);
  });

  it('refuses a decision from a normal user', async () => {
    const list = await ctx.request('/api/admin/withdrawals', { token: adminToken });
    const id = list.body.withdrawals[0].id;
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token, body: { decision: 'approve' },
    });
    assert.equal(res.status, 403);
  });

  it('approving marks the request but executes no payout', async () => {
    const list = await ctx.request('/api/admin/withdrawals', { token: adminToken });
    const id = list.body.withdrawals[0].id;
    const balanceNow = await getBalance(ctx.db, userId);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: adminToken, body: { decision: 'approve', note: 'Manual payout queue' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.withdrawal.status, 'approved_pending_payout');
    assert.equal(res.body.payoutExecuted, false);
    assert.equal(await getBalance(ctx.db, userId), balanceNow);
  });

  it('refuses a second decision on the same request', async () => {
    const list = await ctx.request('/api/admin/withdrawals', { token: adminToken });
    const id = list.body.withdrawals[0].id;
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: adminToken, body: { decision: 'reject' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'ALREADY_DECIDED');
  });

  it('rejecting releases the hold back into the balance', async () => {
    const second = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 200, method: 'bank', destination: 'EG0001' },
    });
    const id = second.body.withdrawal.id;
    const afterHold = await getBalance(ctx.db, userId);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: adminToken, body: { decision: 'reject', note: 'Verification failed' },
    });
    assert.equal(res.body.withdrawal.status, 'rejected');
    assert.equal(await getBalance(ctx.db, userId), afterHold + 200);
  });

  it('never produces a "paid" status anywhere in the schema', async () => {
    const rows = await ctx.db.all('SELECT DISTINCT status FROM withdrawal_requests');
    const statuses = rows.map((r) => r.status);
    assert.ok(!statuses.includes('paid'));
    assert.ok(statuses.every((s) => ['pending_review', 'approved_pending_payout', 'rejected', 'cancelled'].includes(s)));
  });
});
