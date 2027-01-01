import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';

describe('withdrawals: refused until a payout provider exists', () => {
  it('refuses when the feature is disabled and writes nothing', async () => {
    const ctx = await makeApp();
    await noPlatformFee(ctx.db);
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
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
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
    assert.equal(res.body.withdrawal.status, 'requested');
    assert.equal(await getBalance(ctx.db, userId), balanceBefore - 300);
    const hold = await ctx.db.get("SELECT * FROM ledger_entries WHERE kind = 'withdrawal_hold' AND user_id = ?", [userId]);
    assert.equal(Number(hold.amount_cents), -300);
  });

  it('refuses a decision from a normal user', async () => {
    const list = await ctx.request('/api/admin/withdrawals', { token: adminToken });
    const id = list.body.withdrawals[0].id;
    await makeDueNow(ctx.db, id);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token, body: { decision: 'approve' },
    });
    assert.equal(res.status, 403);
  });

  it('approving marks the request but executes no payout', async () => {
    const list = await ctx.request('/api/admin/withdrawals', { token: adminToken });
    const id = list.body.withdrawals[0].id;
    const balanceNow = await getBalance(ctx.db, userId);
    await makeDueNow(ctx.db, id);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: adminToken, body: { decision: 'approve', note: 'Manual payout queue' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.withdrawal.status, 'approved');
    assert.equal(res.body.payoutExecuted, false);
    assert.equal(await getBalance(ctx.db, userId), balanceNow);
  });

  it('refuses a second approval on the same request', async () => {
    const list = await ctx.request('/api/admin/withdrawals', { token: adminToken });
    const id = list.body.withdrawals[0].id;
    await makeDueNow(ctx.db, id);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: adminToken, body: { decision: 'approve' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'ALREADY_DECIDED');
  });

  it('rejecting releases the hold back into the balance', async () => {
    const list = await ctx.request('/api/admin/withdrawals', { token: adminToken });
    const approved = list.body.withdrawals.find((w) => w.status === 'approved');
    const before = await getBalance(ctx.db, userId);
    await makeDueNow(ctx.db, approved.id);
    const res = await ctx.request(`/api/admin/withdrawals/${approved.id}/decision`, {
      method: 'POST', token: adminToken, body: { decision: 'reject', note: 'Verification failed' },
    });
    assert.equal(res.body.withdrawal.status, 'rejected');
    assert.equal(await getBalance(ctx.db, userId), before + Number(approved.amount_cents));
  });

  it('has no status outside the documented states', async () => {
    const rows = await ctx.db.all('SELECT DISTINCT status FROM withdrawal_requests');
    assert.ok(rows.map((r) => r.status).every((s) => ['requested', 'approved', 'rejected', 'paid', 'cancelled'].includes(s)));
  });

  it('refuses to record a payout without a payment reference', async () => {
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 200, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 201);
    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: adminToken, body: { decision: 'approve' },
    });
    const res = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: adminToken, body: { idempotencyKey: 'pay-1', providerRef: '' , proofType: 'bank_transfer', proofRef: 'proof-ref'},
    });
    assert.equal(res.status, 400);
    assert.equal((await ctx.db.all('SELECT * FROM withdrawal_payments')).length, 0);
  });

  it('records a manual payout once, with a proof record and no extra money movement', async () => {
    const list = await ctx.request('/api/admin/withdrawals', { token: adminToken });
    const id = list.body.withdrawals.find((w) => w.status === 'approved').id;
    const before = await getBalance(ctx.db, userId);
    const res = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: adminToken,
      body: { idempotencyKey: 'pay-2', providerRef: 'BANK-TX-99001', proofType: 'bank_transfer', proofRef: 'receipt-99001.pdf' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.payoutExecuted, false);
    assert.equal(res.body.payment.providerRef, 'BANK-TX-99001');
    const wd = await ctx.db.get('SELECT status FROM withdrawal_requests WHERE id = ?', [id]);
    assert.equal(wd.status, 'paid');
    assert.equal(await getBalance(ctx.db, userId), before, 'recording a payout must not move the balance');
    assert.equal((await ctx.db.all('SELECT * FROM withdrawal_payments')).length, 1);
  });

  it('is idempotent: the same key returns the same record and never a second one', async () => {
    const list = await ctx.request('/api/admin/withdrawals', { token: adminToken });
    const id = list.body.withdrawals.find((w) => w.status === 'paid').id;
    const again = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: adminToken,
      body: { idempotencyKey: 'pay-2', providerRef: 'BANK-TX-99001' , proofType: 'bank_transfer', proofRef: 'proof-ref'},
    });
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal((await ctx.db.all('SELECT * FROM withdrawal_payments')).length, 1);
  });

  it('refuses a payout on a request that was never approved', async () => {
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 200, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 201);
    const res = await ctx.request(`/api/admin/withdrawals/${created.body.withdrawal.id}/payment`, {
      method: 'POST', token: adminToken, body: { idempotencyKey: 'pay-3', providerRef: 'X-1' , proofType: 'bank_transfer', proofRef: 'proof-ref'},
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'NOT_APPROVED');
  });

  it('refuses a second open request from the same user', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 200, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'OPEN_WITHDRAWAL_EXISTS');
  });

  it('refuses to record a payout while withdrawals are disabled', async () => {
    const off = await makeApp({ REWARD_MATURITY_DAYS: '0', MIN_WITHDRAWAL_CENTS: '100' });
    const admin = await off.makeAdmin();
    const res = await off.request('/api/admin/withdrawals/wd_any/payment', {
      method: 'POST', token: admin.token, body: { idempotencyKey: 'pay-off', providerRef: 'X-1' , proofType: 'bank_transfer', proofRef: 'proof-ref'},
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'WITHDRAWALS_DISABLED');
  });

  it('pins the rate, its source and the fetch time onto the request', async () => {
    const { updatePlatformSettings } = await import('../src/services/platform-settings.js');
    const fresh = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100' });
    await fundReserve(fresh.db, 1000000);
    const u = await fresh.register('fx-pin@test.local');
    const a = await fresh.makeAdmin('fx-admin@test.local');
    await fresh.request('/api/admin/adjustments', {
      method: 'POST', token: a.token,
      body: { userId: u.body.user.id, amountCents: 1000, reason: 'Test funding', idempotencyKey: 'fx-fund-1' },
    });
    await updatePlatformSettings(fresh.db, { id: a.user.id }, { fxEgpPerUsd: 53.45, withdrawalFeeBp: 300 });
    const res = await fresh.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 300, method: 'bank', destination: 'EG0002' },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = await fresh.db.get('SELECT * FROM withdrawal_requests WHERE id = ?', [res.body.withdrawal.id]);
    assert.equal(Number(row.fx_rate), 53.45);
    assert.equal(row.fx_source, 'manual');
    assert.ok(row.fx_fetched_at, 'the fetch time is stored with the rate');
    assert.equal(Number(row.fee_cents), 9, '3% of 300');
    assert.equal(Number(row.net_cents), 291);
    await updatePlatformSettings(fresh.db, { id: a.user.id }, { fxEgpPerUsd: 60 });
    const after = await fresh.db.get('SELECT * FROM withdrawal_requests WHERE id = ?', [res.body.withdrawal.id]);
    assert.equal(Number(after.fx_rate), 53.45, 'the request keeps the rate it was priced at');
  });
});
