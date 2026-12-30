import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow } from './helpers.js';
import { withdrawableCentsForUser } from '../src/services/coverage.js';

const DAY = 86400000;
const daysAgo = (n) => new Date(Date.now() - n * DAY).toISOString();

async function creditAt(ctx, userId, { id, cents, at, kind = 'admin_adjustment', revenueId = null }) {
  await ctx.db.run(
    `INSERT INTO ledger_entries (id, user_id, kind, amount_cents, currency, ref_type, ref_id, idempotency_key, memo, created_by, created_at, revenue_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, userId, kind, cents, 'USD', null, null, `k-${id}`, 'maturity test', 'test', at, revenueId],
  );
}

describe('a reward is withdrawable only after it has aged 50 days', () => {
  let ctx; let adminToken;

  before(async () => {
    // Default maturity (50) on purpose: this suite is about the rule itself.
    ctx = await makeApp({ WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    const admin = await ctx.makeAdmin();
    adminToken = admin.token;
    await fundReserve(ctx.db, 1000000, 'funding');
  });

  it('earned today: visible in the balance, not withdrawable', async () => {
    const u = await ctx.register('mat1@test.local');
    const uid = u.body.user.id;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', uid]);
    await creditAt(ctx, uid, { id: 'le_mat1', cents: 5000, at: new Date().toISOString() });

    const wallet = await ctx.request('/api/wallet', { token: u.body.token });
    assert.equal(wallet.body.wallet.balances.availableCents, 5000, 'the balance shows it immediately');
    assert.equal(await withdrawableCentsForUser(ctx.db, uid, { maturityDays: 50 }), 0);

    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 600, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'NOT_COVERED');
    assert.equal(res.body.error.details.maturityDays, 50);
  });

  it('at day 49 it is still locked, at day 51 it is payable', async () => {
    const u = await ctx.register('mat2@test.local');
    const uid = u.body.user.id;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', uid]);
    await creditAt(ctx, uid, { id: 'le_mat2', cents: 5000, at: daysAgo(49) });
    assert.equal(await withdrawableCentsForUser(ctx.db, uid, { maturityDays: 50 }), 0, 'day 49 is not enough');
    const blocked = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 600, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(blocked.status, 409);

    // The ledger is append-only, so "a day later" is a second credit that is
    // already 61 days old rather than an edit of the first row.
    const u2 = await ctx.register('mat2b@test.local');
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', u2.body.user.id]);
    await creditAt(ctx, u2.body.user.id, { id: 'le_mat2b', cents: 5000, at: daysAgo(51) });
    assert.equal(await withdrawableCentsForUser(ctx.db, u2.body.user.id, { maturityDays: 50 }), 5000, 'day 51 is payable');
    const ok = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u2.body.token, body: { amountCents: 600, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(ok.status, 201);
  });

  it('the coverage gate still applies after maturity', async () => {
    const bare = await makeApp({ WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    const u = await bare.register('mat3@test.local');
    const uid = u.body.user.id;
    await bare.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', uid]);
    // Aged, but nothing was ever collected and the reserve is empty.
    await creditAt(bare, uid, { id: 'le_mat3', cents: 5000, at: daysAgo(120) });
    assert.equal(await withdrawableCentsForUser(bare.db, uid, { maturityDays: 50 }), 0);
    const res = await bare.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 600, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'NOT_COVERED');
  });

  it('a provider reward counts only when it is both aged and confirmed', async () => {
    // No reserve here: nothing can stand in for a provider that has not paid.
    const bare = await makeApp({ WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '500' });
    const u = await bare.register('mat4@test.local');
    const uid = u.body.user.id;
    await bare.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', uid]);
    await bare.db.run(
      "INSERT INTO provider_revenue (id, provider, event_id, gross_cents, currency, status, fee_cents, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
      ['rev_mat4', 'offerwallgg', 'tx-mat4', 800, 'USD', 'pending', 0, daysAgo(90), daysAgo(90)],
    );
    await creditAt(bare, uid, { id: 'le_mat4', cents: 800, at: daysAgo(90), kind: 'offer_reward', revenueId: 'rev_mat4' });
    assert.equal(await withdrawableCentsForUser(bare.db, uid, { maturityDays: 50 }), 0, 'aged but not confirmed');
    await bare.db.run("UPDATE provider_revenue SET status = 'confirmed' WHERE id = 'rev_mat4'");
    assert.equal(await withdrawableCentsForUser(bare.db, uid, { maturityDays: 50 }), 800);
  });

  it('the due date is the later of the handling delay and the maturity floor', async () => {
    const u = await ctx.register('mat5@test.local');
    const uid = u.body.user.id;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', uid]);
    await creditAt(ctx, uid, { id: 'le_mat5', cents: 5000, at: daysAgo(51) });
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 600, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(created.status, 201);
    const row = await ctx.db.get('SELECT due_at, sequence FROM withdrawal_requests WHERE id = ?', [created.body.withdrawal.id]);
    const due = Date.parse(row.due_at);
    assert.equal(Number(row.sequence), 1);
    assert.ok(due >= Date.now() + 39 * DAY, 'the 40-day handling delay still applies');
    assert.ok(due >= Date.parse(daysAgo(51)) + 50 * DAY, 'and never earlier than the maturity floor');
  });

  it('no stored balance or past entry is recalculated by the new rule', async () => {
    const u = await ctx.register('mat6@test.local');
    const uid = u.body.user.id;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', uid]);
    await creditAt(ctx, uid, { id: 'le_mat6', cents: 3000, at: daysAgo(10) });
    const before = await ctx.db.get('SELECT amount_cents, created_at FROM ledger_entries WHERE id = ?', ['le_mat6']);
    const wallet = await ctx.request('/api/wallet', { token: u.body.token });
    assert.equal(wallet.body.wallet.balances.availableCents, 3000, 'the balance itself is unchanged');
    const after = await ctx.db.get('SELECT amount_cents, created_at FROM ledger_entries WHERE id = ?', ['le_mat6']);
    assert.deepEqual(after, before, 'the ledger row is untouched');
    assert.equal(await withdrawableCentsForUser(ctx.db, uid, { maturityDays: 50 }), 0);
  });
});

describe('the $6 minimum', () => {
  it('refuses 5.99 and accepts 6.00 once the reward has aged', async () => {
    const ctx = await makeApp({ WITHDRAWALS_ENABLED: 'true' });
    await fundReserve(ctx.db, 1000000, 'funding');
    const u = await ctx.register('min6@test.local');
    const uid = u.body.user.id;
    await ctx.db.run('UPDATE users SET country = ? WHERE id = ?', ['EG', uid]);
    await creditAt(ctx, uid, { id: 'le_min6', cents: 2000, at: daysAgo(51) });

    const low = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 599, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(low.status, 400, '5.99 is below the minimum');
    assert.match(String(low.body.error.message), /600|minimum/i);

    const exact = await ctx.request('/api/withdrawals', {
      method: 'POST', token: u.body.token, body: { amountCents: 600, method: 'bank', destination: 'EG0001' },
    });
    assert.equal(exact.status, 201);
  });
});
