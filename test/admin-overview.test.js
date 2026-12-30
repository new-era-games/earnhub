import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { adminOverview, rangeOf } from '../src/services/admin-overview.js';
import { computeBalances } from '../src/services/balances.js';

// The overview is one read of numbers other screens already own. These tests
// pin that it agrees with them and that no figure is counted twice.
describe('admin overview: one truth, read from the ledger', () => {
  let ctx; let admin; let user;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '600' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    admin = await ctx.makeAdmin();
    const reg = await ctx.register('overview@test.local');
    user = { token: reg.body.token, id: reg.body.user.id };
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: user.id, amountCents: 2000, reason: 'Overview test funding', idempotencyKey: 'ov-fund-1' },
    });
    await makeDueNow(ctx.db, user.id);
  });

  it('only names a range it knows, and falls back to daily', () => {
    assert.equal(rangeOf('weekly'), 'weekly');
    assert.equal(rangeOf('yearly'), 'yearly');
    assert.equal(rangeOf('nonsense'), 'daily');
    assert.equal(rangeOf(undefined), 'daily');
  });

  it('agrees with the wallet for the withdrawable number', async () => {
    const overview = await adminOverview(ctx.db, { range: 'daily' });
    const buckets = await computeBalances(ctx.db, user.id);
    assert.equal(overview.money.withdrawableCents, buckets.availableCents);
    assert.equal(overview.money.withdrawableCents, 2000);
  });

  it('counts the users and the new ones', async () => {
    const overview = await adminOverview(ctx.db, { range: 'daily' });
    assert.equal(overview.users.total, 2, 'the admin and the user');
    assert.equal(overview.users.admins, 1);
    assert.equal(overview.users.newToday, 2);
  });

  it('reports the reserve and the coverage position without inventing money', async () => {
    const overview = await adminOverview(ctx.db, { range: 'daily' });
    assert.equal(overview.money.reserveCents, 1000000);
    assert.equal(overview.money.funded, true);
    assert.equal(overview.money.shortfallCents, 0);
    assert.equal(overview.money.liabilitiesCents, 2000);
    // No provider revenue was recorded, so confirmed revenue is zero, not a guess.
    assert.equal(overview.money.confirmedRevenueCents, 0);
  });

  it('a pending withdrawal shows in the count and in the reserved bucket, once', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 600, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(res.status, 201);
    const overview = await adminOverview(ctx.db, { range: 'daily' });
    assert.equal(overview.withdrawals.pendingCount, 1);
    assert.equal(overview.withdrawals.pendingCents, 600);
    assert.equal(overview.money.reservedCents, 600, 'the money moved from available to reserved, not both');
    assert.equal(overview.money.withdrawableCents, 1400);
    assert.equal(overview.withdrawals.byStatus.requested.count, 1);
  });

  it('the series carries one row per bucket with real numbers', async () => {
    const overview = await adminOverview(ctx.db, { range: 'daily' });
    assert.ok(overview.series.length >= 1);
    const row = overview.series[overview.series.length - 1];
    assert.ok(row.bucket);
    assert.equal(row.newUsers, 2);
    assert.ok(Number.isFinite(row.earnedCents));
  });

  it('the route answers with the overview and refuses a non-admin', async () => {
    const ok = await ctx.request('/api/admin/overview?range=weekly', { token: admin.token });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.range, 'weekly');
    assert.ok(ok.body.money);
    const plain = await ctx.register('overview-plain@test.local');
    assert.equal((await ctx.request('/api/admin/overview', { token: plain.body.token })).status, 403);
  });
});
