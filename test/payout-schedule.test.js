import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, makeDueNow, noPlatformFee } from './helpers.js';
import { offerwallggSignature } from '../src/providers/offerwallgg-postback.js';

const SECRET = 'sched-secret';
const DAY = 24 * 60 * 60 * 1000;

function signed(params) {
  const q = new URLSearchParams(params);
  q.set('signature', offerwallggSignature({
    userId: params.userId, transactionId: params.transactionId, currencyAmount: params.currencyAmount,
  }, SECRET));
  return `/api/providers/offerwallgg/postback?${q.toString()}`;
}

describe('payout schedule and reversal safety', () => {
  let ctx, admin, token, userId;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', OFFERWALLGG_ENABLED: 'true', OFFERWALLGG_SECRET: SECRET, WITHDRAWALS_ENABLED: 'true' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 1000000);
    const reg = await ctx.register('sched@test.local');
    token = reg.body.token; userId = reg.body.user.id;
    admin = await ctx.makeAdmin();
    await ctx.request(signed({ userId, transactionId: 's-1', currencyAmount: '10.00', status: 'credited' }));
  });

  const wallet = async () => (await ctx.request('/api/wallet', { token })).body.wallet.balances;

  test('rewards are spendable immediately: no pending bucket', async () => {
    const w = await wallet();
    assert.equal(w.availableCents, 1000);
    assert.equal(w.pendingCents, 0);
  });

  test('the first request is due in 40 days, the next one in 10', async () => {
    const first = await ctx.request('/api/withdrawals', { method: 'POST', token, body: { amountCents: 600, method: 'vodafone_cash', destination: '01000000000' } });
    assert.equal(first.status, 201);
    const row = await ctx.db.get('SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC', [userId]);
    assert.equal(Number(row.sequence), 1);
    const dueIn = Math.round((Date.parse(row.due_at) - Date.parse(row.created_at)) / DAY);
    assert.equal(dueIn, 40);

    const decision = await ctx.request(`/api/admin/withdrawals/${row.id}/decision`, { method: 'POST', token: admin.token, body: { decision: 'reject', note: 'schedule test' } });
    assert.equal(decision.status, 200);

    const second = await ctx.request('/api/withdrawals', { method: 'POST', token, body: { amountCents: 600, method: 'vodafone_cash', destination: '01000000000' } });
    assert.equal(second.status, 201);
    const row2 = await ctx.db.get('SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC', [userId]);
    assert.equal(Number(row2.sequence), 2);
    assert.equal(Math.round((Date.parse(row2.due_at) - Date.parse(row2.created_at)) / DAY), 10);
  });

  test('minimum withdrawal is 5 dollars', async () => {
    const tooSmall = await ctx.request('/api/withdrawals', { method: 'POST', token, body: { amountCents: 499, method: 'vodafone_cash', destination: '01000000000' } });
    assert.ok([400, 409].includes(tooSmall.status), `expected a refusal, got ${tooSmall.status}`);
  });

  test('a provider reversal cancels or reduces a queued withdrawal and never goes negative', async () => {
    // Clear the queue so the arithmetic is exact.
    const open = await ctx.db.all("SELECT * FROM withdrawal_requests WHERE user_id = ? AND status IN ('requested','pending_review','approved')", [userId]);
    for (const w of open) {
      await ctx.request(`/api/admin/withdrawals/${w.id}/decision`, { method: 'POST', token: admin.token, body: { decision: 'reject', note: 'reset' } });
    }
    const start = await wallet();
    const req = await ctx.request('/api/withdrawals', { method: 'POST', token, body: { amountCents: 800, method: 'vodafone_cash', destination: '01000000000' } });
    assert.equal(req.status, 201);
    const before = await wallet();
    assert.equal(before.availableCents, start.availableCents - 800);

    const reversed = await ctx.request(signed({ userId, transactionId: 's-1', currencyAmount: '-10.00', status: 'reversed' }));
    assert.equal(reversed.status, 200);
    const after = await wallet();
    assert.ok(after.availableCents >= 0, 'available never goes negative');
    assert.equal(after.availableCents, 0);
    const rows = await ctx.db.all('SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC', [userId]);
    const latest = rows[0];
    assert.equal(latest.status, 'cancelled', 'the request that depended on the reversed reward is cancelled');
    assert.match(String(latest.decision_note || ''), /reversed the reward/i);
  });
});
