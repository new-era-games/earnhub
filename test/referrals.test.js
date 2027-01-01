import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, ip } from './helpers.js';
import { getBalance } from '../src/services/ledger.js';

describe('referral rewards', () => {
  let ctx; let referrer; let invited;

  before(async () => {
    ctx = await makeApp();
    referrer = await ctx.register('ref@test.local', { displayName: 'Referrer', country: 'Egypt' });
    invited = await ctx.register('friend@test.local', {
      displayName: 'Friend', country: 'Egypt', referralCode: referrer.body.user.referralCode,
    });
  });

  it('pays nothing at sign-up', async () => {
    assert.equal(await getBalance(ctx.db, referrer.body.user.id), 0);
  });

  it('pays the bonus only after the invited account earns once', async () => {
    assert.equal(await getBalance(ctx.db, referrer.body.user.id), 0);
    const claim = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token: invited.body.token, headers: { 'idempotency-key': 'friend-claim-1' },
    });
    assert.equal(claim.status, 201);
    assert.equal(await getBalance(ctx.db, invited.body.user.id), 20);
    assert.equal(await getBalance(ctx.db, referrer.body.user.id), 50);
  });

  it('pays the bonus only once per invited account', async () => {
    await ctx.request('/api/me', { method: 'PATCH', token: referrer.body.token, body: { country: 'Egypt' } });
    const second = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token: referrer.body.token, headers: { 'idempotency-key': 'referrer-claim-1' },
    });
    assert.equal(second.status, 201);
    const referralEntries = await ctx.db.all(
      "SELECT * FROM ledger_entries WHERE ref_type = 'referral' AND user_id = ?", [referrer.body.user.id],
    );
    assert.equal(referralEntries.length, 1);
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

    const flag = await ctx.db.get(
      "SELECT kind, severity FROM activity_log WHERE user_id = ? AND kind = 'referral_same_network'",
      [owner.body.user.id],
    );
    assert.ok(flag, 'the same-network referral is recorded as a signal');
    assert.equal(flag.severity, 'high');
    assert.equal(await getBalance(ctx.db, owner.body.user.id), 50, 'the bonus is still paid');
  });
});
