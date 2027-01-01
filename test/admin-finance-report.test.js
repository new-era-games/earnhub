import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { financeReport } from '../src/services/admin-finance.js';
import { postLedgerEntry } from '../src/services/ledger.js';

// The finance report must never count the same money twice: a reward is a cost,
// a confirmed revenue is not cash, a settlement is cash, and a payout closes a
// liability that was already counted.
describe('admin finance report: five states, no double counting', () => {
  let ctx; let admin; let user;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'true', MIN_WITHDRAWAL_CENTS: '600' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 500000);
    admin = await ctx.makeAdmin();
    const reg = await ctx.register('fin-report@test.local');
    user = { token: reg.body.token, id: reg.body.user.id };
    await ctx.request('/api/admin/adjustments', {
      method: 'POST', token: admin.token,
      body: { userId: user.id, amountCents: 5000, reason: 'Finance report funding', idempotencyKey: 'fr-1' },
    });
    // A real reward, so 'earned' is a reward and not an admin adjustment.
    await postLedgerEntry(ctx.db, {
      userId: user.id, kind: 'task_reward', amountCents: 500,
      refType: 'task', refId: 'task-fin-1', idempotencyKey: 'fin-reward-1', memo: 'finance report test', createdBy: 'test',
    });
    // A confirmed provider revenue row: real revenue, but not cash.
    await ctx.db.run(
      `INSERT INTO provider_revenue (id, provider, event_id, gross_cents, currency, status, fee_cents, note, created_at, updated_at)
       VALUES ('prv-fin-1','offerwallgg','evt-1',1200,'USD','confirmed',0,NULL,?,?)`,
      [new Date().toISOString(), new Date().toISOString()],
    );
    // A settlement: cash that actually arrived.
    await ctx.request('/api/admin/finance/settlements', {
      method: 'POST', token: admin.token,
      body: { provider: 'offerwallgg', amountCents: 800, reference: 'SETTLE-1', source: 'bank_transfer', periodStart: '2026-12-01', periodEnd: '2026-12-31' },
    });
  });

  it('reports every state from its own source', async () => {
    const report = await financeReport(ctx.db, { range: 'daily' });
    assert.equal(report.states.earnedCents, 500, 'the reward credited to the user, not the admin adjustment');
    assert.equal(report.states.confirmedRevenueCents, 1200, 'confirmed provider revenue');
    assert.equal(report.states.availableCents, 5500, 'still withdrawable');
    assert.equal(report.states.collectedCents, 800, 'the settlement that arrived');
    assert.equal(report.states.paidCents, 0, 'nothing paid yet');
  });

  it('revenue is confirmed provider money plus platform fees, never the settlement', async () => {
    const report = await financeReport(ctx.db, { range: 'daily' });
    assert.equal(report.revenue.providerConfirmedCents, 1200);
    assert.equal(report.revenue.platformFeesCents, 0);
    assert.equal(report.revenue.totalConfirmedCents, 1200);
    assert.equal(report.revenue.providerPendingCents, 0);
  });

  it('the reserve and the settlements are reported separately', async () => {
    const report = await financeReport(ctx.db, { range: 'daily' });
    assert.equal(report.reserve.balanceCents, 500000);
    assert.equal(report.reserve.inCents, 500000);
    assert.equal(report.settlements.receivedCents, 800);
    assert.equal(report.settlements.count, 1);
  });

  it('a payout closes a liability without becoming a second expense', async () => {
    const created = await ctx.request('/api/withdrawals', {
      method: 'POST', token: user.token,
      body: { amountCents: 600, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(created.status, 201);
    const id = created.body.withdrawal.id;
    await makeDueNow(ctx.db, id);
    await ctx.request('/api/admin/withdrawals/' + id + '/decision', { method: 'POST', token: admin.token, body: { decision: 'approve' } });
    const paid = await ctx.request('/api/admin/withdrawals/' + id + '/payment', {
      method: 'POST', token: admin.token, body: { providerRef: 'BANK-FIN-1', proofType: 'bank_transfer', proofRef: 'proof-ref', idempotencyKey: 'fr-pay-1' },
    });
    assert.equal(paid.status, 200);

    const report = await financeReport(ctx.db, { range: 'daily' });
    assert.equal(report.states.paidCents, 600);
    assert.equal(report.expense.rewardsIssuedCents, 500, 'the reward is the expense, once');
    assert.equal(report.expense.payoutsRecordedCents, 600, 'the payout is reported, not added to expense');
    assert.equal(report.liabilities.availableCents, 4900);
  });

  it('the coverage position matches the report', async () => {
    const report = await financeReport(ctx.db, { range: 'daily' });
    const covered = report.coverage.coveredCents;
    assert.equal(covered, report.states.collectedCents + report.reserve.balanceCents);
    assert.equal(report.coverage.funded, covered >= report.liabilities.totalCents);
  });

  it('the series carries revenue, fees and expense per bucket', async () => {
    const report = await financeReport(ctx.db, { range: 'daily' });
    assert.ok(report.series.length >= 1);
    const total = report.series.reduce((sum, row) => sum + row.revenueCents, 0);
    assert.equal(total, 1200, 'confirmed revenue appears once in the series');
  });

  it('every query in the report binds exactly what its SQL asks for', async () => {
    // D1 refuses a query whose parameter count does not match its placeholders;
    // node:sqlite used to tolerate it, which let a mismatch reach staging. The
    // local driver now refuses it too, so calling the report on a database with
    // rows in every table is enough to catch it.
    await ctx.db.run(
      `INSERT INTO platform_reserve_movements (id, amount_cents, direction, reason, ref, created_by, created_at)
       VALUES ('prv-bind-1', 100, 'in', 'binding test', NULL, 'test', ?)`,
      [new Date().toISOString()],
    );
    const report = await financeReport(ctx.db, { range: 'weekly' });
    assert.ok(report);
    const monthly = await financeReport(ctx.db, { range: 'monthly' });
    assert.ok(monthly);
    const yearly = await financeReport(ctx.db, { range: 'yearly' });
    assert.ok(yearly);
  });

  it('the route answers and a non-finance role is refused', async () => {
    const ok = await ctx.request('/api/admin/finance/report?range=weekly', { token: admin.token });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.range, 'weekly');
    const support = await ctx.register('fin-support@test.local');
    await ctx.db.run("UPDATE users SET role = 'admin', admin_role = 'support_admin' WHERE id = ?", [support.body.user.id]);
    const login = await ctx.request('/api/auth/login', { method: 'POST', body: { email: 'fin-support@test.local', password: 'TestPassword123' } });
    assert.equal((await ctx.request('/api/admin/finance/report', { token: login.body.token })).status, 403);
  });
});
