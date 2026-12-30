import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';
import { releaseMatureRewards } from '../src/services/rewards.js';
import { offerwallggSignature } from '../src/providers/offerwallgg-postback.js';

const SECRET = 'test-offerwallgg-secret';
const DAY = 24 * 60 * 60 * 1000;

function signed(params) {
  const q = new URLSearchParams(params);
  q.set('signature', offerwallggSignature({
    userId: params.userId, transactionId: params.transactionId, currencyAmount: params.currencyAmount,
  }, SECRET));
  return `/api/providers/offerwallgg/postback?${q.toString()}`;
}

describe('pending -> available release', () => {
  let ctx, admin, token, userId;

  before(async () => {
    ctx = await makeApp({ OFFERWALLGG_ENABLED: 'true', OFFERWALLGG_SECRET: SECRET });
    const reg = await ctx.register('release@test.local');
    token = reg.body.token; userId = reg.body.user.id;
    admin = await ctx.makeAdmin();
  });

  const wallet = async () => (await ctx.request('/api/wallet', { token })).body.wallet.balances;

  test('a conversion lands in pending and stays there before the hold ends', async () => {
    await ctx.request(signed({ userId, transactionId: 'rel-1', currencyAmount: '1.00', status: 'credited' }));
    const w = await wallet();
    assert.equal(w.pendingCents, 100);
    assert.equal(w.availableCents, 0);
    const early = await releaseMatureRewards(ctx.db, { now: new Date(Date.now() + 10 * DAY) });
    assert.equal(early.released.length, 0);
    assert.equal((await wallet()).pendingCents, 100);
  });

  test('after 62 days it moves to available with two append-only entries', async () => {
    const result = await releaseMatureRewards(ctx.db, { now: new Date(Date.now() + 63 * DAY) });
    assert.equal(result.released.length, 1);
    const w = await wallet();
    assert.equal(w.pendingCents, 0);
    assert.equal(w.availableCents, 100);
    const rows = await ctx.db.all("SELECT kind, amount_cents FROM ledger_entries WHERE ref_type = 'reward_release' ORDER BY kind");
    assert.deepEqual(rows.map((r) => [r.kind, r.amount_cents]), [['reward_release', -100], ['reward_released', 100]]);
  });

  test('running the job again releases nothing twice', async () => {
    const again = await releaseMatureRewards(ctx.db, { now: new Date(Date.now() + 64 * DAY) });
    assert.equal(again.released.length, 0);
    assert.equal((await wallet()).availableCents, 100);
  });

  test('a reversed conversion is never released', async () => {
    await ctx.request(signed({ userId, transactionId: 'rel-2', currencyAmount: '2.00', status: 'credited' }));
    await ctx.request(signed({ userId, transactionId: 'rel-2', currencyAmount: '-2.00', status: 'reversed' }));
    const result = await releaseMatureRewards(ctx.db, { now: new Date(Date.now() + 63 * DAY) });
    const skipped = result.skipped.find((s) => s.refId === 'rel-2');
    assert.equal(skipped?.reason, 'reversed');
    assert.equal((await wallet()).pendingCents, 0);
  });

  test('an admin can release or cancel by hand, and only an admin can', async () => {
    await ctx.request(signed({ userId, transactionId: 'rel-3', currencyAmount: '3.00', status: 'credited' }));
    const entry = await ctx.db.get("SELECT id FROM ledger_entries WHERE ref_id = 'rel-3' AND kind = 'reward_pending'");
    const forbidden = await ctx.request(`/api/admin/rewards/${entry.id}/release`, { method: 'POST', token });
    assert.equal(forbidden.status, 403);
    const ok = await ctx.request(`/api/admin/rewards/${entry.id}/release`, { method: 'POST', token: admin.token });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.released, true);
    const afterRelease = await wallet();
    assert.equal(afterRelease.availableCents, 400);

    await ctx.request(signed({ userId, transactionId: 'rel-4', currencyAmount: '1.50', status: 'credited' }));
    const entry4 = await ctx.db.get("SELECT id FROM ledger_entries WHERE ref_id = 'rel-4' AND kind = 'reward_pending'");
    const cancelled = await ctx.request(`/api/admin/rewards/${entry4.id}/cancel`, { method: 'POST', token: admin.token, body: { reason: 'provider dispute' } });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.cancelled, true);
    assert.equal((await wallet()).pendingCents, 0);
  });

  test('the ledger still balances after releases and cancellations', async () => {
    const totals = await ctx.db.get(`
      SELECT SUM(CASE WHEN kind IN ('reward_pending','reward_release') THEN amount_cents ELSE 0 END) AS pending,
             SUM(CASE WHEN kind IN ('offer_reward','survey_reward','ad_reward','task_reward','referral_reward','reward_released','reward_reversal') THEN amount_cents ELSE 0 END) AS available
      FROM ledger_entries WHERE user_id = ?`, [userId]);
    const w = await wallet();
    assert.equal(Number(totals.pending), w.pendingCents);
    assert.equal(Number(totals.available), w.availableCents);
  });

  test('the hold length comes from config, not the code', async () => {
    const custom = await makeApp({ OFFERWALLGG_ENABLED: 'true', OFFERWALLGG_SECRET: SECRET, PENDING_HOLD_DAYS: '7' });
    assert.equal(custom.config.pendingHoldDays, 7);
    const reg = await custom.register('hold7@test.local');
    await custom.request(signed({ userId: reg.body.user.id, transactionId: 'hold-7', currencyAmount: '1.00', status: 'credited' }));
    const early = await releaseMatureRewards(custom.db, { olderThanDays: custom.config.pendingHoldDays, now: new Date(Date.now() + 6 * DAY) });
    assert.equal(early.released.length, 0);
    const later = await releaseMatureRewards(custom.db, { olderThanDays: custom.config.pendingHoldDays, now: new Date(Date.now() + 8 * DAY) });
    assert.equal(later.released.length, 1);
  });

  test('a reversal debits pending while held and available after release', async () => {
    await ctx.request(signed({ userId, transactionId: 'buck-1', currencyAmount: '2.00', status: 'credited' }));
    const held = await ctx.db.get("SELECT id FROM ledger_entries WHERE ref_id = 'buck-1' AND kind = 'reward_pending'");
    const before = await wallet();
    const reversed = await ctx.request(`/api/admin/ledger/${held.id}/reverse`, {
      method: 'POST', token: admin.token, body: { reason: 'held reward reversal test' },
    });
    assert.equal(reversed.status, 200);
    const afterHeld = await wallet();
    assert.equal(afterHeld.pendingCents, before.pendingCents - 200);
    assert.equal(afterHeld.availableCents, before.availableCents, 'a held reward never touches available');

    await ctx.request(signed({ userId, transactionId: 'buck-2', currencyAmount: '2.00', status: 'credited' }));
    const credit2 = await ctx.db.get("SELECT id FROM ledger_entries WHERE ref_id = 'buck-2' AND kind = 'reward_pending'");
    await ctx.request(`/api/admin/rewards/${credit2.id}/release`, { method: 'POST', token: admin.token });
    const beforeRel = await wallet();
    const reversed2 = await ctx.request(`/api/admin/ledger/${credit2.id}/reverse`, {
      method: 'POST', token: admin.token, body: { reason: 'released reward reversal test' },
    });
    assert.equal(reversed2.status, 200);
    const afterRel = await wallet();
    assert.equal(afterRel.availableCents, beforeRel.availableCents - 200, 'a released reward comes out of available');
    assert.equal(afterRel.pendingCents, beforeRel.pendingCents);
  });
});
