import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { effectiveMinCents, listMethodsForUser } from '../src/services/withdrawal-methods.js';

// The platform minimum is the floor the server enforces. A method row can set a
// higher floor, but it can never drag the displayed minimum below the platform
// one: the form would then invite an amount the server refuses.
describe('the minimum a user sees is the minimum the server enforces', () => {
  let ctx; let user; let admin; let userId;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '600' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    const reg = await ctx.register('minimum@test.local');
    user = { token: reg.body.token, id: reg.body.user.id };
    userId = user.id;
    admin = await ctx.makeAdmin();
    const adj = await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId, amountCents: 3000, reason: 'Minimum test funding', idempotencyKey: 'min-fund-1' },
    });
    assert.equal(adj.status, 201);
    await makeDueNow(ctx.db, userId);
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', userId]);
  });

  it('takes the higher of the method floor and the platform floor', () => {
    assert.equal(effectiveMinCents(500, 600), 600, 'a stored 500 cannot undercut a 600 platform minimum');
    assert.equal(effectiveMinCents(900, 600), 900, 'a method may ask for more');
    assert.equal(effectiveMinCents(null, 600), 600, 'no method floor means the platform floor');
    assert.equal(effectiveMinCents(500, null), 500, 'no platform floor leaves the method floor');
    assert.equal(effectiveMinCents(null, null), null, 'nothing configured, nothing to show');
    assert.equal(effectiveMinCents(0, 600), 600, 'zero is not a floor');
  });

  it('the methods list shows 6.00 USD even though the row was configured at 5.00', async () => {
    const cfg = await ctx.request('/api/admin/withdrawal-methods/eg_instapay/config', {
      method: 'POST', token: admin.token,
      body: { feeFlatCents: 0, minCents: 500, etaDaysMin: 0, etaDaysMax: 1 },
    });
    assert.equal(cfg.status, 200);
    assert.equal(cfg.body.method.min_cents, 500, 'the admin sees the raw configured floor');
    const state = await ctx.request('/api/admin/withdrawal-methods/eg_instapay/state', {
      method: 'POST', token: admin.token, body: { state: 'untested', reason: 'minimum display test' },
    });
    assert.equal(state.status, 200);

    const listed = await ctx.request('/api/withdrawal-methods', { token: user.token });
    assert.equal(listed.status, 200);
    const instapay = listed.body.methods.find((m) => m.id === 'eg_instapay');
    assert.ok(instapay, 'the configured method is listed');
    assert.equal(instapay.minCents, 600, 'the user never sees a minimum below the platform one');

    // The service is what the route calls, so check it directly too.
    const direct = await listMethodsForUser(ctx.db, { country: 'EG' }, { minWithdrawalCents: 600 });
    assert.equal(direct.methods.find((m) => m.id === 'eg_instapay').minCents, 600);
  });

  it('refuses 5.99 and accepts 6.00', async () => {
    const low = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 599, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(low.status, 400);
    assert.match(low.body.error.message, /Minimum withdrawal is 600 cents/);

    const ok = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 600, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(ok.status, 201);
  });

  it('refuses an amount below a method floor that is higher than the platform one', async () => {
    // A second user, so the open request above does not block this one.
    const reg = await ctx.register('minimum2@test.local');
    const other = { token: reg.body.token, id: reg.body.user.id };
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', other.id]);
    const adj = await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: other.id, amountCents: 3000, reason: 'Method floor test funding', idempotencyKey: 'min-fund-2' },
    });
    assert.equal(adj.status, 201);
    await makeDueNow(ctx.db, other.id);

    // Live is a real-transfer state in the product; the test sets it directly so
    // the request path can be exercised without inventing a transfer.
    await ctx.db.run("UPDATE withdrawal_methods SET min_cents = 900, state = 'live' WHERE id = 'eg_instapay'");

    const below = await ctx.request('/api/withdrawals', {
      method: 'POST', token: other.token,
      body: { amountCents: 800, method: 'eg_instapay', destination: 'ziad@instapay' },
    });
    assert.equal(below.status, 400);
    assert.match(below.body.error.message, /Minimum withdrawal for this method is 900 cents/);

    const atFloor = await ctx.request('/api/withdrawals', {
      method: 'POST', token: other.token,
      body: { amountCents: 900, method: 'eg_instapay', destination: 'ziad@instapay' },
    });
    assert.equal(atFloor.status, 201);
  });
});
