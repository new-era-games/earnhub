import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, ip } from './helpers.js';
import { getBalance, postLedgerEntry } from '../src/services/ledger.js';
import {
  maybeRewardReferrer, REFERRAL_REWARD_CENTS, REFERRAL_QUALIFY_CENTS,
} from '../src/services/tasks.js';
import { offerwallggSignature } from '../src/providers/offerwallgg-postback.js';

// The invite pays 8 Nova to the referrer, and only once the invited account has
// earned 100 Nova in total. Total earned, not the balance it happens to hold:
// spending or withdrawing later must not take a referral back.

const seedEarned = (db, userId, cents, tag) => postLedgerEntry(db, {
  userId, kind: 'task_reward', amountCents: cents, idempotencyKey: `seed-${tag}-${userId}`,
});

describe('referral rewards', () => {
  let ctx; let referrer; let invited;

  before(async () => {
    ctx = await makeApp();
    referrer = await ctx.register('ref@test.local', { displayName: 'Referrer', country: 'Egypt' });
    invited = await ctx.register('friend@test.local', {
      displayName: 'Friend', country: 'Egypt', referralCode: referrer.body.user.referralCode,
    });
  });

  it('pays 8 Nova and asks for 100 Nova of earnings', () => {
    assert.equal(REFERRAL_REWARD_CENTS, 8);
    assert.equal(REFERRAL_QUALIFY_CENTS, 100);
  });

  it('pays nothing at sign-up', async () => {
    assert.equal(await getBalance(ctx.db, referrer.body.user.id), 0);
  });

  it('a single small task does not qualify the invite', async () => {
    const claim = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token: invited.body.token, headers: { 'idempotency-key': 'friend-claim-1' },
    });
    assert.equal(claim.status, 201);
    assert.equal(await getBalance(ctx.db, invited.body.user.id), 5);
    assert.equal(await getBalance(ctx.db, referrer.body.user.id), 0, '5 Nova earned is below the bar');
    assert.equal(await maybeRewardReferrer(ctx.db, ctx.config, invited.body.user.id), null);
  });

  it('pays the bonus once the invited account has earned 100 Nova in total', async () => {
    await seedEarned(ctx.db, invited.body.user.id, 95, 'to-hundred');
    const paid = await maybeRewardReferrer(ctx.db, ctx.config, invited.body.user.id);
    assert.ok(paid, 'the bonus is posted');
    assert.equal(await getBalance(ctx.db, referrer.body.user.id), 8);
    const entries = await ctx.db.all(
      "SELECT amount_cents FROM ledger_entries WHERE kind = 'referral_reward' AND user_id = ?",
      [referrer.body.user.id],
    );
    assert.equal(entries.length, 1);
    assert.equal(Number(entries[0].amount_cents), 8);
  });

  it('pays the bonus only once per invited account', async () => {
    await seedEarned(ctx.db, invited.body.user.id, 500, 'more-earning');
    assert.equal(await maybeRewardReferrer(ctx.db, ctx.config, invited.body.user.id), null);
    const entries = await ctx.db.all(
      "SELECT COUNT(*) AS n FROM ledger_entries WHERE kind = 'referral_reward' AND user_id = ?",
      [referrer.body.user.id],
    );
    assert.equal(Number(entries[0].n), 1);
    assert.equal(await getBalance(ctx.db, referrer.body.user.id), 8);
  });

  it('reports invites and rewarded counts', async () => {
    const res = await ctx.request('/api/referrals', { token: referrer.body.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.invitedCount, 1);
    assert.equal(res.body.rewardedCount, 1);
    assert.equal(res.body.code, referrer.body.user.referralCode);
  });

  it('gives every account a distinct referral code', async () => {
    assert.notEqual(referrer.body.user.referralCode, invited.body.user.referralCode);
  });

  it('flags two accounts on one network and still pays the bonus', async () => {
    // The review policy says: record the signal, let a person decide, never
    // deduct on suspicion. This is the half a test can hold down.
    const net = '203.0.113.77';
    const owner = await ctx.register('same-net-a@test.local', {
      displayName: 'Same Net A', country: 'Egypt',
    }, { headers: ip(net) });
    const invitedB = await ctx.register('same-net-b@test.local', {
      displayName: 'Same Net B', country: 'Egypt', referralCode: owner.body.user.referralCode,
    }, { headers: ip(net) });

    const claim = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token: invitedB.body.token, headers: { 'idempotency-key': 'same-net-b-claim', ...ip(net) },
    });
    assert.equal(claim.status, 201);
    await seedEarned(ctx.db, invitedB.body.user.id, 95, 'same-net');
    await maybeRewardReferrer(ctx.db, ctx.config, invitedB.body.user.id);

    const flag = await ctx.db.get(
      "SELECT kind, severity FROM activity_log WHERE user_id = ? AND kind = 'referral_same_network'",
      [owner.body.user.id],
    );
    assert.ok(flag, 'the same-network referral is recorded as a signal');
    assert.equal(flag.severity, 'high');
    assert.equal(await getBalance(ctx.db, owner.body.user.id), 8, 'the bonus is still paid');
  });
});

// An offer credit counts toward the bar: the earning does not have to come from
// a task. This is the path a real invited account takes most of the time.
describe('referral qualification from an offer credit', () => {
  const SECRET = 'referral-secret';

  it('pays the bonus when a provider credit takes the invited account to 100 Nova', async () => {
    const ctx = await makeApp({ OFFERWALLGG_ENABLED: 'true', OFFERWALLGG_SECRET: SECRET });
    const referrer = await ctx.register('offer-ref@test.local', { country: 'Egypt' });
    const invited = await ctx.register('offer-friend@test.local', {
      country: 'Egypt', referralCode: referrer.body.user.referralCode,
    });
    await seedEarned(ctx.db, invited.body.user.id, 95, 'offer-bar');
    assert.equal(await getBalance(ctx.db, referrer.body.user.id), 0);

    const params = {
      userId: invited.body.user.id, transactionId: 'ref-offer-tx-1',
      currencyAmount: '5', status: 'credited',
    };
    const q = new URLSearchParams(params);
    q.set('signature', offerwallggSignature({
      userId: params.userId, transactionId: params.transactionId, currencyAmount: params.currencyAmount,
    }, SECRET));
    const res = await ctx.request(`/api/providers/offerwallgg/postback?${q.toString()}`);
    assert.equal(res.status, 200);
    assert.equal(await getBalance(ctx.db, referrer.body.user.id), 8, 'the bonus is posted from the credit path');
  });
});
