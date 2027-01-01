import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { computeBalances, platformPosition } from '../src/services/balances.js';
import { postLedgerEntry } from '../src/services/ledger.js';

describe('four balances derived from the ledger', () => {
  let ctx; let userId; let token; let adminToken;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '100' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    const user = await ctx.register('buckets@test.local');
    token = user.body.token;
    userId = user.body.user.id;
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
  });

  it('starts at zero in every bucket', async () => {
    const b = await computeBalances(ctx.db, userId);
    assert.deepEqual([b.pendingCents, b.availableCents, b.reservedCents, b.paidCents], [0, 0, 0, 0]);
    assert.equal(b.balanced, true);
  });

  it('a pending reward is not spendable and not counted as available', async () => {
    await postLedgerEntry(ctx.db, { userId, kind: 'reward_pending', amountCents: 500, idempotencyKey: 'p1' });
    const b = await computeBalances(ctx.db, userId);
    assert.equal(b.pendingCents, 500);
    assert.equal(b.availableCents, 0);
    const wallet = await ctx.request('/api/wallet', { token });
    assert.equal(wallet.body.wallet.balanceCents, 0, 'available balance must stay zero');
    assert.equal(wallet.body.wallet.balances.pendingCents, 500);
  });

  it('releasing a pending reward moves it into available', async () => {
    await postLedgerEntry(ctx.db, { userId, kind: 'reward_release', amountCents: -500, idempotencyKey: 'p2' });
    await postLedgerEntry(ctx.db, { userId, kind: 'reward_released', amountCents: 500, idempotencyKey: 'p3' });
    const b = await computeBalances(ctx.db, userId);
    assert.equal(b.pendingCents, 0);
    assert.equal(b.availableCents, 500);
    assert.equal(b.balanced, true);
  });

  it('a withdrawal moves available into reserved, then into paid', async () => {
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 200, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 201);
    let b = await computeBalances(ctx.db, userId);
    assert.equal(b.availableCents, 300);
    assert.equal(b.reservedCents, 200);
    assert.equal(b.balanced, true);

    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    await ctx.request(`/api/admin/withdrawals/${id}/decision`, { method: 'POST', token: adminToken, body: { decision: 'approve' } });
    const paid = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: adminToken, body: { idempotencyKey: 'k1', providerRef: 'REF-1' , proofType: 'bank_transfer', proofRef: 'proof-ref'},
    });
    assert.equal(paid.status, 200);
    b = await computeBalances(ctx.db, userId);
    assert.equal(b.reservedCents, 0);
    assert.equal(b.paidCents, 200);
    assert.equal(b.availableCents, 300);
    assert.equal(b.balanced, true);
  });

  it('a rejected withdrawal returns reserved money to available', async () => {
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 100, method: 'bank', destination: 'EG0001' },
    });
    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    await ctx.request(`/api/admin/withdrawals/${id}/decision`, { method: 'POST', token: adminToken, body: { decision: 'reject', note: 'Destination could not be verified' } });
    const b = await computeBalances(ctx.db, userId);
    assert.equal(b.reservedCents, 0);
    assert.equal(b.availableCents, 300);
    assert.equal(b.balanced, true);
  });

  it('the ledger stays append-only: updates and deletes are refused', async () => {
    await assert.rejects(() => ctx.db.run("UPDATE ledger_entries SET amount_cents = 999999 WHERE user_id = ?", [userId]),
      /append-only/);
    await assert.rejects(() => ctx.db.run('DELETE FROM ledger_entries WHERE user_id = ?', [userId]), /append-only/);
  });

  it('reports platform liabilities with no invented revenue or margin', async () => {
    const position = await platformPosition(ctx.db);
    assert.equal(position.liabilities.availableCents, 300);
    assert.equal(position.revenue.confirmedCents, 0);
    assert.equal(position.revenue.basis, 'no verified provider revenue recorded yet');
    assert.equal(position.margin.available, false);
    assert.match(position.margin.reason, /No confirmed provider revenue/);
    const api = await ctx.request('/api/admin/finance', { token: adminToken });
    assert.equal(api.status, 200);
    assert.equal(api.body.margin.available, false);
  });

  it('a normal user cannot read the platform finance view', async () => {
    const res = await ctx.request('/api/admin/finance', { token });
    assert.equal(res.status, 403);
  });
});
