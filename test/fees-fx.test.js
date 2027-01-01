import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow } from './helpers.js';
import { feeForAmount, egpEstimate } from '../src/services/platform-settings.js';
import { computeBalances } from '../src/services/balances.js';

describe('platform withdrawal fee: 3% by default, a setting not a constant', () => {
  let ctx; let adminToken; let user; let userId;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    user = await ctx.register('fee@test.local');
    userId = user.body.user.id;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', userId]);
    await fundReserve(ctx.db, 100000, 'funding');
    await ctx.db.run(
      `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ['le_fee1', userId, 'admin_adjustment', 5000, 'USD', null, null, 'adj-fee1', 'test', 'test', new Date().toISOString()],
    );
  });

  it('the fee maths rounds down and never overcharges', () => {
    assert.equal(feeForAmount(1000, 300), 30);
    assert.equal(feeForAmount(999, 300), 29, '29.97 cents rounds down to 29');
    assert.equal(feeForAmount(500, 300), 15);
    assert.equal(feeForAmount(1000, 0), 0);
    assert.equal(egpEstimate(970, 50), 48500, '9.70 USD at 50 EGP = 485.00 EGP');
    assert.equal(egpEstimate(970, null), null, 'no rate, no estimate');
  });

  it('a request stores the gross, the fee and the net, and the ledger clears the hold', async () => {
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.body.token,
      body: { amountCents: 1000, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 201);
    const row = await ctx.db.get('SELECT amount_cents, fee_cents, net_cents FROM withdrawal_requests WHERE id = ?', [created.body.withdrawal.id]);
    assert.equal(Number(row.amount_cents), 1000);
    assert.equal(Number(row.fee_cents), 30);
    assert.equal(Number(row.net_cents), 970);

    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    await ctx.request(`/api/admin/withdrawals/${id}/decision`, { method: 'POST', token: adminToken, body: { decision: 'approve' } });
    const paid = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: adminToken, body: { providerRef: 'FEE-REF-1', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'fee-pay-1' },
    });
    assert.equal(paid.status, 200);
    const b = await computeBalances(ctx.db, userId);
    assert.equal(b.paidCents, 970, 'the user is paid the net');
    assert.equal(b.reservedCents, 0, 'the hold is fully cleared, fee included');
    assert.equal(b.availableCents, 4000);
    assert.equal(b.balanced, true);
  });

  it('the admin changes the fee and the next request uses it', async () => {
    const set = await ctx.request('/api/admin/settings', {
      method: 'POST', token: adminToken, body: { withdrawalFeeBp: 500 },
    });
    assert.equal(set.status, 200);
    assert.equal(set.body.settings.withdrawalFeePercent, 5);
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.body.token,
      body: { amountCents: 1000, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 201);
    const row = await ctx.db.get('SELECT fee_cents, net_cents FROM withdrawal_requests WHERE id = ?', [created.body.withdrawal.id]);
    assert.equal(Number(row.fee_cents), 50);
    assert.equal(Number(row.net_cents), 950);
    // Put it back so the rest of the suite sees the documented default.
    await ctx.request('/api/admin/settings', { method: 'POST', token: adminToken, body: { withdrawalFeeBp: 300 } });
  });

  it('an EGP estimate appears only when an admin has set a rate, and it carries the date', async () => {
    const before = await ctx.request('/api/withdrawal-methods', { token: user.body.token });
    assert.equal(before.body.fx.egpPerUsd, null, 'no rate is invented');
    const set = await ctx.request('/api/admin/settings', {
      method: 'POST', token: adminToken, body: { fxEgpPerUsd: 50.25 },
    });
    assert.equal(set.status, 200);
    assert.ok(set.body.settings.fxUpdatedAt, 'the date the rate was set is recorded');
    const after = await ctx.request('/api/withdrawal-methods', { token: user.body.token });
    assert.equal(after.body.fx.egpPerUsd, 50.25);
    assert.ok(after.body.fx.updatedAt);
    const fresh = await ctx.register('fee-fx@test.local');
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', fresh.body.user.id]);
    await ctx.db.run(
      `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ['le_fee2', fresh.body.user.id, 'admin_adjustment', 3000, 'USD', null, null, 'adj-fee2', 'test', 'test', new Date().toISOString()],
    );
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: fresh.body.token,
      body: { amountCents: 1000, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 201);
    const row = await ctx.db.get('SELECT fx_rate, fx_rate_at, fx_estimate_cents, net_cents FROM withdrawal_requests WHERE id = ?', [created.body.withdrawal.id]);
    assert.equal(row.fx_rate, '50.25');
    assert.ok(row.fx_rate_at);
    assert.equal(Number(row.fx_estimate_cents), Math.round((Number(row.net_cents) / 100) * 50.25 * 100));
  });

  it('a nonsense rate is refused rather than guessed', async () => {
    const bad = await ctx.request('/api/admin/settings', { method: 'POST', token: adminToken, body: { fxEgpPerUsd: -5 } });
    assert.equal(bad.status, 400);
    const badFee = await ctx.request('/api/admin/settings', { method: 'POST', token: adminToken, body: { withdrawalFeeBp: 9000 } });
    assert.equal(badFee.status, 400);
  });
});
