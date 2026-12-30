import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';
import { computeBalances } from '../src/services/balances.js';

// The full withdrawal cycle, with the flag on in tests only. Nothing here
// contacts a payout provider: recording a payout is a bookkeeping entry that
// moves money from reserved to paid, and the request never leaves the server.
describe('withdrawal cycle: request -> approve -> payout, and request -> reject', () => {
  let ctx; let user; let admin; let userId;

  const buckets = async () => computeBalances(ctx.db, userId);

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    const reg = await ctx.register('cycle@test.local');
    user = { token: reg.body.token, id: reg.body.user.id };
    userId = user.id;
    admin = await ctx.makeAdmin();
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId, amountCents: 2000, reason: 'Cycle test funding', idempotencyKey: 'cycle-fund-1' },
    });
  });

  it('starts with 20.00 USD available and nothing reserved', async () => {
    const b = await buckets();
    assert.equal(b.availableCents, 2000);
    assert.equal(b.reservedCents, 0);
    assert.equal(b.balanced, true);
  });

  it('reserves the money the moment a request is made', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 500, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(res.status, 201);
    const b = await buckets();
    assert.equal(b.availableCents, 1500);
    assert.equal(b.reservedCents, 500);
    assert.equal(b.balanced, true);
    assert.equal(await getBalance(ctx.db, userId), 1500);
  });

  it('refuses a second request while one is open', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 500, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'OPEN_WITHDRAWAL_EXISTS');
    const b = await buckets();
    assert.equal(b.reservedCents, 500);
  });

  it('approving does not move money, it only changes the state', async () => {
    const list = await ctx.request('/api/withdrawals', { token: user.token });
    const id = list.body.withdrawals[0].id;
    await makeDueNow(ctx.db, id);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'approve' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.payoutExecuted, false);
    const b = await buckets();
    assert.equal(b.availableCents, 1500);
    assert.equal(b.reservedCents, 500);
    assert.equal(b.balanced, true);
  });

  it('refuses to record a payout without a provider reference', async () => {
    const list = await ctx.request('/api/withdrawals', { token: user.token });
    const id = list.body.withdrawals[0].id;
    const res = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token, body: { idempotencyKey: 'pay-cycle-1' },
    });
    assert.equal(res.status, 400);
    const b = await buckets();
    assert.equal(b.reservedCents, 500);
  });

  it('records the payout once: reserved -> paid, total unchanged', async () => {
    const list = await ctx.request('/api/withdrawals', { token: user.token });
    const id = list.body.withdrawals[0].id;
    const res = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token,
      body: { idempotencyKey: 'pay-cycle-1', providerRef: 'BANK-TX-9911', note: 'Manual bank transfer' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.payoutExecuted, false);
    const b = await buckets();
    assert.equal(b.availableCents, 1500);
    assert.equal(b.reservedCents, 0);
    assert.equal(b.paidCents, 500);
    assert.equal(b.balanced, true);
    assert.equal(await getBalance(ctx.db, userId), 1500);
  });

  it('never records the same payout twice', async () => {
    const list = await ctx.request('/api/withdrawals', { token: user.token });
    const id = list.body.withdrawals[0].id;
    const res = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token,
      body: { idempotencyKey: 'pay-cycle-1', providerRef: 'BANK-TX-9911' },
    });
    assert.equal(res.body.duplicate, true);
    const b = await buckets();
    assert.equal(b.paidCents, 500);
    assert.equal(b.balanced, true);
  });

  it('rejecting a new request returns the hold to the available balance', async () => {
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 300, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(created.status, 201);
    let b = await buckets();
    assert.equal(b.availableCents, 1200);
    assert.equal(b.reservedCents, 300);

    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'reject', note: 'Destination does not match the account name' },
    });
    assert.equal(res.status, 200);
    b = await buckets();
    assert.equal(b.availableCents, 1500);
    assert.equal(b.reservedCents, 0);
    assert.equal(b.balanced, true);
  });

  it('notifies the user about the decision', async () => {
    const notes = await ctx.request('/api/notifications', { token: user.token });
    assert.ok(notes.body.notifications.some((n) => n.kind === 'withdrawal'));
    assert.ok(notes.body.notifications.some((n) => /Destination does not match/.test(n.body || '')));
  });

  it('keeps the whole ledger balanced at the end', async () => {
    const b = await buckets();
    assert.equal(b.balanced, true);
    const row = await ctx.db.get('SELECT COALESCE(SUM(amount_cents),0) AS total FROM ledger_entries WHERE user_id = ?', [userId]);
    assert.equal(
      b.availableCents + b.pendingCents + b.reservedCents + b.paidCents,
      Number(row.total),
    );
  });
});

describe('withdrawals stay closed by default', () => {
  it('answers 409 and moves no money while the flag is off', async () => {
    const ctx = await makeApp();
    await noPlatformFee(ctx.db);
    const reg = await ctx.register('closed@test.local');
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: reg.body.token,
      body: { amountCents: 100, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'WITHDRAWALS_DISABLED');
    const rows = await ctx.db.all('SELECT * FROM withdrawal_requests');
    assert.equal(rows.length, 0);
  });
});
