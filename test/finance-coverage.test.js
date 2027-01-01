import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { computeBalances, platformPosition } from '../src/services/balances.js';
import { postLedgerEntry } from '../src/services/ledger.js';
import { insertProviderRevenueIfAbsent, setProviderRevenueStatus } from '../src/db/repo.js';
import { reverseRewardSafely } from '../src/services/rewards.js';
import { withdrawableCentsForUser } from '../src/services/coverage.js';

const now = () => new Date().toISOString();

async function credit(ctx, userId, { cents, key, revenueId = null, kind = 'offer_reward' }) {
  await postLedgerEntry(ctx.db, { userId, kind, amountCents: cents, idempotencyKey: key, revenueId });
}

describe('money coverage: five states, no uncovered payout', () => {
  let ctx; let admin;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    await noPlatformFee(ctx.db);
    admin = await ctx.makeAdmin();
  });

  it('a reward whose provider revenue is still pending is not withdrawable', async () => {
    const u = await ctx.register('cov1@test.local');
    const userId = u.body.user.id;
    await insertProviderRevenueIfAbsent(ctx.db, {
      provider: 'offerwallgg', eventId: 'tx-cov-1', grossCents: 800, at: now(), status: 'pending',
    });
    const rev = await ctx.db.get("SELECT id FROM provider_revenue WHERE event_id = 'tx-cov-1'");
    await credit(ctx, userId, { cents: 800, key: 'c1', revenueId: rev.id });

    const b = await computeBalances(ctx.db, userId);
    assert.equal(b.availableCents, 800, 'earned reward is visible in the wallet');
    assert.equal(await withdrawableCentsForUser(ctx.db, userId), 0, 'but none of it is payable yet');

    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 800, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'NOT_COVERED');
    assert.equal((await computeBalances(ctx.db, userId)).availableCents, 800, 'no money moved');
  });

  it('the owner reserve covers platform-issued rewards up to what was actually funded', async () => {
    const u = await ctx.register('cov2@test.local');
    const userId = u.body.user.id;
    await credit(ctx, userId, { cents: 2000, key: 'c2', kind: 'admin_adjustment' });
    assert.equal(await withdrawableCentsForUser(ctx.db, userId), 0, 'nothing funded yet');
    await fundReserve(ctx.db, 700, 'partial funding');
    assert.equal(await withdrawableCentsForUser(ctx.db, userId), 700, 'covered up to the reserve, not the promise');
  });

  it('payout before the due date is rejected even when the money is covered', async () => {
    const u = await ctx.register('cov3@test.local');
    const userId = u.body.user.id;
    await fundReserve(ctx.db, 100000, 'funding');
    await credit(ctx, userId, { cents: 600, key: 'c3', kind: 'admin_adjustment' });
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 600, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 201);
    const id = created.body.withdrawal.id;
    assert.ok(created.body.withdrawal.due_at, 'the request carries its own due date');

    const early = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'approve' },
    });
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, 'NOT_DUE_YET');

    await makeDueNow(ctx.db, id);
    const ok = await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'approve' },
    });
    assert.equal(ok.status, 200);

    await ctx.db.run('UPDATE withdrawal_requests SET due_at = ? WHERE id = ?',
      [new Date(Date.now() + 86400000).toISOString(), id]);
    const notDue = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token,
      body: { providerRef: 'BANK-REF-1', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'pay-early-1' },
    });
    assert.equal(notDue.status, 409);
    assert.equal(notDue.body.error.code, 'NOT_DUE_YET');
  });

  it('a payout cannot be recorded twice, and every payout keeps its reference', async () => {
    const u = await ctx.register('cov4@test.local');
    const userId = u.body.user.id;
    await fundReserve(ctx.db, 100000, 'funding');
    await credit(ctx, userId, { cents: 700, key: 'c4', kind: 'admin_adjustment' });
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 700, method: 'bank', destination: 'EG0001' },
    });
    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'approve' },
    });
    const body = { providerRef: 'BANK-REF-4', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'pay-4' };
    const first = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token, body,
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.duplicate, false);
    const second = await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token, body,
    });
    assert.equal(second.status, 200);
    assert.equal(second.body.duplicate, true, 'the same operation is a no-op the second time');
    const rows = await ctx.db.get('SELECT COUNT(*) AS c FROM withdrawal_payments WHERE withdrawal_id = ?', [id]);
    assert.equal(Number(rows.c), 1, 'one payment row, not two');
    const b = await computeBalances(ctx.db, userId);
    assert.equal(b.paidCents, 700);
    assert.equal(b.reservedCents, 0);
    assert.equal(b.availableCents, 0);
    assert.equal(b.balanced, true);
    const payments = await ctx.request('/api/admin/withdrawals/payments', { token: admin.token });
    assert.equal(payments.body.payments[0].provider_ref, 'BANK-REF-4');
  });

  it('a provider reversal after payout is a claim under review: no debt, no block', async () => {
    const u = await ctx.register('cov5@test.local');
    const userId = u.body.user.id;
    await fundReserve(ctx.db, 100000, 'funding');
    await credit(ctx, userId, { cents: 900, key: 'c5', kind: 'admin_adjustment' });
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 900, method: 'bank', destination: 'EG0001' },
    });
    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    await ctx.request(`/api/admin/withdrawals/${id}/decision`, {
      method: 'POST', token: admin.token, body: { decision: 'approve' },
    });
    await ctx.request(`/api/admin/withdrawals/${id}/payment`, {
      method: 'POST', token: admin.token, body: { providerRef: 'BANK-REF-5', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'pay-5' },
    });
    const before = await computeBalances(ctx.db, userId);
    assert.equal(before.availableCents, 0);

    const out = await reverseRewardSafely(ctx.db, {
      userId, amountCents: 900, idempotencyKey: 'rev-5',
      refType: 'conversion', refId: 'offerwallgg:tx-cov-5', memo: 'provider reversed after payout',
    });
    assert.equal(out.debited, 0, 'nothing left to debit');
    const after = await computeBalances(ctx.db, userId);
    assert.equal(after.availableCents, 0, 'no negative balance and no debt row');
    const claim = await ctx.db.get("SELECT * FROM provider_claims WHERE transaction_id = 'tx-cov-5'");
    assert.ok(claim, 'the loss is recorded as a claim');
    assert.equal(claim.status, 'open');
    assert.equal(claim.amount_cents, 900);
    await credit(ctx, userId, { cents: 600, key: 'c5b', kind: 'admin_adjustment' });
    const again = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 500, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(again.status, 201, 'his next withdrawal is not blocked by the claim');
  });

  it('only a settlement turns expected revenue into collected money', async () => {
    const u = await ctx.register('cov6@test.local');
    const userId = u.body.user.id;
    await insertProviderRevenueIfAbsent(ctx.db, {
      provider: 'offerwallgg', eventId: 'tx-cov-6', grossCents: 1200, at: now(), status: 'pending',
    });
    const rev = await ctx.db.get("SELECT id FROM provider_revenue WHERE event_id = 'tx-cov-6'");
    await credit(ctx, userId, { cents: 1200, key: 'c6', revenueId: rev.id });

    const before = await ctx.request('/api/admin/finance', { token: admin.token });
    assert.equal(before.body.collectedCents, 0, 'expected revenue is never counted as collected');

    await setProviderRevenueStatus(ctx.db, 'offerwallgg', 'tx-cov-6', 'confirmed');
    await ctx.db.run(
      `INSERT INTO provider_settlements (id, provider, period_start, period_end, amount_cents, received_at, reference, source, note, idempotency_key, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      ['set_cov6', 'offerwallgg', null, null, 1200, now(), 'WIRE-COV6', 'bank_transfer', 'test', 'settle:cov6', 'test', now()],
    );
    const after = await ctx.request('/api/admin/finance', { token: admin.token });
    assert.equal(after.body.collectedCents, 1200, 'collected money moves only with a settlement row');
    assert.equal(await withdrawableCentsForUser(ctx.db, userId), 1200, 'confirmed revenue is payable');
  });

  it('the platform refuses a payout when real money does not cover it', async () => {
    const bare = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    await noPlatformFee(bare.db);
    const u = await bare.register('cov7@test.local');
    const userId = u.body.user.id;
    await credit(bare, userId, { cents: 1000, key: 'c7', kind: 'admin_adjustment' });
    const created = await bare.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 1000, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 409);
    assert.equal(created.body.error.code, 'NOT_COVERED');
    const pos = await platformPosition(bare.db);
    assert.equal(pos.funded, false, 'an empty reserve with no settlements cannot pay');
  });
});
