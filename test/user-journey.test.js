import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fundReserve, noPlatformFee } from './helpers.js';
import { insertTask } from '../src/db/repo.js';
import { newId } from '../src/core/ids.js';

// The whole journey a new person takes, in one place, through the real HTTP
// surface: sign up, verify, earn, wallet, invite, support, notifications,
// profile, and the two doors that must stay shut (provider offers and
// withdrawals). Every step asserts what the person is told, not just a code.
describe('a new person, from sign-up to a closed withdrawal', () => {
  let ctx; let token; let userId;

  before(async () => {
    ctx = await makeApp({ REWARD_MATURITY_DAYS: '0', WITHDRAWALS_ENABLED: 'false' });
    await noPlatformFee(ctx.db);
    await fundReserve(ctx.db, 100000);
    // The seed carries onboarding tasks only; the wall is the earning source.
    // A provider-shaped task is created here so the "not claimable" path is
    // still exercised.
    await insertTask(ctx.db, {
      id: newId('tsk'), slug: 'test-provider-task', title: 'Provider task fixture',
      description: 'Fixture', category: 'offer', rewardCents: 5, verification: 'provider',
      provider: 'ads', sortOrder: 90,
    });
  });

  it('signs up, and is told plainly that email verification needs a provider', async () => {
    const reg = await ctx.register('journey@test.local');
    assert.equal(reg.status, 201);
    token = reg.body.token;
    userId = reg.body.user.id;
    assert.ok(reg.body.user.referralCode, 'a referral code is created with the account');
    const verify = await ctx.request('/api/auth/verify-email/request', { method: 'POST', token });
    assert.equal(verify.status, 503);
    assert.equal(verify.body.error.code, 'EMAIL_NOT_CONFIGURED');
  });

  it('sees the tasks, with the provider ones marked as not claimable', async () => {
    const res = await ctx.request('/api/tasks', { token });
    assert.equal(res.status, 200);
    const ad = res.body.tasks.find((t) => t.slug === 'test-provider-task');
    assert.equal(ad.claimable, false);
    assert.equal(ad.verification, 'provider');
    const own = res.body.tasks.find((t) => t.slug === 'profile-country');
    assert.equal(own.claimable, true);
  });

  it('is refused when claiming a provider task, with the reason', async () => {
    const res = await ctx.request('/api/tasks/test-provider-task/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'journey-ad-0001' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'PROVIDER_VERIFICATION_REQUIRED');
  });

  it('saves the profile and the country', async () => {
    const res = await ctx.request('/api/me', { method: 'PATCH', token, body: { displayName: 'Journey', country: 'Egypt' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.country, 'Egypt');
  });

  it('earns from the task the server verifies itself, once', async () => {
    const first = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'journey-country-0001' },
    });
    assert.equal(first.status, 201);
    const again = await ctx.request('/api/tasks/profile-country/claim', {
      method: 'POST', token, headers: { 'idempotency-key': 'journey-country-0002' },
    });
    assert.ok([200, 201, 409].includes(again.status));
    const wallet = await ctx.request('/api/wallet', { token });
    assert.equal(wallet.body.wallet.balances.availableCents, 20, 'paid once');
  });

  it('has a referral code and a wallet that adds up', async () => {
    const ref = await ctx.request('/api/referrals', { token });
    assert.equal(ref.status, 200);
    const wallet = await ctx.request('/api/wallet', { token });
    const b = wallet.body.wallet.balances;
    assert.equal(b.availableCents + b.pendingCents + b.reservedCents + b.paidCents, 20);
    assert.equal(b.availableCents, 20);
  });

  it('opens a support ticket and replies in the same thread', async () => {
    const ticket = await ctx.request('/api/support/tickets', {
      method: 'POST', token, body: { category: 'missing_reward', subject: 'A reward is missing', message: 'It was not credited.' },
    });
    assert.equal(ticket.status, 201);
    const reply = await ctx.request(`/api/support/tickets/${ticket.body.ticket.id}/messages`, {
      method: 'POST', token, body: { message: 'Adding the offer reference.' },
    });
    assert.equal(reply.status, 200);
    const list = await ctx.request('/api/support/tickets', { token });
    assert.ok(list.body.tickets.some((t) => t.id === ticket.body.ticket.id));
  });

  it('is refused a withdrawal while the platform has none open', async () => {
    const res = await ctx.request('/api/withdrawals', {
      method: 'POST', token, body: { amountCents: 600, method: 'bank', destination: 'EG380019000500000000263180002' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'WITHDRAWALS_DISABLED');
    const wallet = await ctx.request('/api/wallet', { token });
    assert.equal(wallet.body.wallet.balances.availableCents, 20, 'nothing moved');
  });

  it('has only its own notifications, and no offer to complete', async () => {
    const notes = await ctx.request('/api/notifications', { token });
    assert.equal(notes.status, 200);
    assert.equal(typeof notes.body.unread, 'number');
    assert.ok(notes.body.notifications.every((n) => n.id), 'every notification is a real record');
    const offers = await ctx.request('/api/offers', { token });
    assert.equal(offers.status, 200);
    assert.deepEqual(offers.body.offers, []);
    assert.match(offers.body.note, /signed provider callback/);
  });
});
